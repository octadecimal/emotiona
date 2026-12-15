# Emotiona service

One binary serves the built Studio, a health check and the v1 API on one origin. The v1 contract is in [the service README](../../docs/solar-ridge/service/README.md).

## Run it

```sh
EMOTIONA_DATA_DIR=/var/lib/emotiona cargo run --locked --release -p emotiona-api
```

The service logs one line to stderr when it is ready. It names the address, release, static directory, data directory and run limit.

## Environment

Only `EMOTIONA_DATA_DIR` is required. An invalid or missing value stops the service at start with an `invalid EMOTIONA_...` error.

| Variable | Default | Rules |
| --- | --- | --- |
| `EMOTIONA_DATA_DIR` | none, required | An existing directory that does not contain, and is not inside, `EMOTIONA_STATIC_DIR`. The service keeps its SQLite database, `accounts.sqlite3`, there and creates the file on first use (mode 0600 on Unix). The account commands need it too. |
| `EMOTIONA_ADDR` | `127.0.0.1:8080` | A socket address such as `0.0.0.0:8080` or `[::1]:8081`. |
| `EMOTIONA_STATIC_DIR` | unset | A built Studio: a directory that holds `index.html`, `sign-in.html` and `.vite/manifest.json` (Vite's `build.manifest`) with a `sign-in.html` entry. Unset serves the API only. |
| `EMOTIONA_RELEASE` | `dev` | Any non-empty UTF-8 text. It is reported by the health endpoint. |
| `EMOTIONA_MAX_RUNS` | one less than the CPU count, at least 1 | A positive integer. |
| `EMOTIONA_DRAIN_SECONDS` | `10` | A positive integer. |

## Accounts

Accounts live in `accounts.sqlite3` inside `EMOTIONA_DATA_DIR`. Passwords are stored only as argon2id hashes. A database written by a newer release is refused at start.

Two commands create accounts. Each reads the password from stdin to the end, drops one trailing newline and then one trailing carriage return, and needs `EMOTIONA_DATA_DIR`.

```sh
printf '%s\n' "$PASSWORD" | emotiona-api create-root studio-root
printf '%s\n' "$PASSWORD" | emotiona-api create-member studio-member
```

- A username is lowercased, then must be 1 to 32 characters of `a-z`, `0-9`, `.`, `_` or `-`, starting with a letter or digit. Names are unique.
- A password is 1 to 1024 bytes of UTF-8.
- `create-root` refuses to run once any root account exists, whatever its name.
- A success prints `created root account <name>` or `created member account <name>` to stderr and exits 0. A failure prints `error: <message>` and exits 1. Any other arguments print the usage and exit 2.

Do not put a password on the command line. Pipe it, so it stays out of shell history and the process list.

## Sign-in

Every `/api` path except `GET /api/health` and `POST /api/auth/login` needs a signed-in session. This includes `/api/v1/*`, `/api/auth/me`, `/api/auth/logout` and unknown `/api` paths, however they are spelled (`/%61pi`, `//api`, `/./api`). A request without a valid session gets 401 `unauthenticated`. Studio's own pages and code need a session too; see [Static files](#static-files). Only the sign-in page and its files are public.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/auth/login` | Body exactly `{"username": "...", "password": "..."}`, at most 4 KiB. 200 returns `{"username","role"}` and sets the cookie. 400 `invalid_login` for any other body. 401 `invalid_credentials` for an unknown user, a wrong password or a disabled account, with identical bodies. 429 `too_many_attempts` with `Retry-After`. |
| `POST /api/auth/logout` | Ends the session. 204, and the cookie is cleared. |
| `GET /api/auth/me` | 200 with `{"username","role"}`. |

The cookie is `__Host-emotiona_session=<token>; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict`. It is cleared with an empty value and `Max-Age=0`. The token is 32 random bytes in base64url. Only its SHA-256 is stored. Auth responses carry `Cache-Control: no-store`.

A session ends after 12 hours without a request or 7 days after sign-in. It is deleted when its account is disabled, when its password is reset or changed (the session that changed it stays), and when root revokes it. Activity is recorded at most once a minute.

**Unsafe methods.** Any method other than GET, HEAD and OPTIONS on an `/api` path other than health must carry exactly one `Origin` that is `http://` or `https://` plus the `Host` header's authority and nothing else, compared without regard to case. A `Sec-Fetch-Site` header, when present, must be `same-origin`. Otherwise the answer is 403 `forbidden_origin`. The body must then be `application/json`, or the answer is 415. A client that is not a browser sends the cookie and such an `Origin` itself.

**Attempt limit.** Failed sign-ins are counted in a sliding 900-second window: 5 per username (case-insensitive, unknown and invalid names included) and 20 per client address. A limited request answers 429 without checking the password. A success clears that username's failures. Counts are kept in memory and reset when the service restarts.

**Client address.** This is the TCP peer. When the peer is a loopback address, which is where `cloudflared` connects from, exactly one parsable `CF-Connecting-IP` header names the visitor instead. From any other peer the header is ignored.

**Local preview.** Chromium and Firefox accept `Secure` cookies on `http://127.0.0.1` and `http://localhost`, so sign-in works there without TLS. Safari does not. Use the HTTPS tailnet URL in Safari.

## Account management

The root account creates and manages member accounts over the API. Every signed-in account can change its own password. Studio has pages for both.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/admin/accounts` | 200 with `{"accounts": [...]}`, the root account first and then by username. |
| `POST /api/admin/accounts` | Body `{"username", "password"}`. 201 returns the new member. 422 `invalid_username` or `invalid_password`. 409 `username_taken` for a duplicate in any letter case. |
| `POST /api/admin/accounts/{username}/disable` | Body `{}`. 200 returns the account, disabled, with 0 sessions. Its sessions are deleted in the same transaction. |
| `POST /api/admin/accounts/{username}/enable` | Body `{}`. 200 returns the account. Sessions that were deleted stay deleted. |
| `POST /api/admin/accounts/{username}/password` | Body `{"password"}`. 200 returns the account with 0 sessions. Sets the password and deletes all of the account's sessions. 422 `invalid_password`. |
| `POST /api/admin/accounts/{username}/sessions/revoke` | Body `{}`. 200 returns the account with 0 sessions. |
| `POST /api/auth/password` | Body `{"currentPassword", "newPassword"}`. 204. The current session stays and the account's other sessions are deleted. 403 `incorrect_password`, 422 `invalid_password`, 409 `credentials_changed`, 429 `too_many_attempts` with `Retry-After`. |

An account is `{"username", "role", "disabled", "createdAt", "sessions"}`. `role` is `root` or `member`, `createdAt` is whole seconds since the Unix epoch, and `sessions` counts the live ones: seen within 12 hours and signed in within 7 days.

- A request body is a JSON object of at most 4 KiB with exactly the fields shown, or the answer is 400 `invalid_request`. Usernames and passwords follow the rules in [Accounts](#accounts). The `{username}` in a path is lowercased the same way. An invalid or unknown name is 404 `account_not_found`, and a bad password for the reset is checked first.
- Only the root account may use `/api/admin`. Any other signed-in account gets 403 `forbidden` on every path below it, however it is spelled (`/%61pi/admin`, `//api/admin`) and whether or not the path exists. Without a session the answer is 401, and the origin and content-type rules in [Sign-in](#sign-in) still apply.
- The root account is protected in the account store, not only here. Disabling, enabling, resetting or revoking it answers 409 `root_protected`, and nothing changes an account's role. Its owner changes its password through `/api/auth/password`.
- The current password is checked for `/api/auth/password`. A wrong one counts as a failed attempt for the username and the client address, exactly like a failed sign-in, and a limited request answers 429 without checking the password. A success clears the username's failures. A new password that is empty or longer than 1024 bytes is refused first and costs no attempt.
- Each account has a credential version that disabling, enabling, a password change or reset and revoking sessions all increase. A password change is stored only if the acting session still exists and the version is the one its current-password check saw. If another change or an admin action got there first, nothing is written and the answer is 409 `credentials_changed` ("The password or account changed during this request. Sign in again."). Two concurrent changes let exactly one win. Upgrading a version 1 database deletes the sessions of accounts that are already disabled, so enabling one later does not bring them back.
- A sign-in is stored the same way: if the account was disabled, reset or revoked after its password was checked and before its session was stored, no session is created and the answer is the usual 401 `invalid_credentials`.
- A wrong method on any of these routes answers a JSON 405 `method_not_allowed` with `Allow` and `Cache-Control: no-store`. A `{username}` that is not valid UTF-8 once decoded, or not a valid username, is 404 `account_not_found`.
- Passwords are hashed before the database lock is taken, and neither passwords nor tokens are logged. Storage failures log `<operation> failed: <error>` and answer 500.
- Every response from these routes carries `Cache-Control: no-store`.

## Health

`GET /api/health` returns 200 with `Cache-Control: no-store` and this body.

```json
{"status":"ok","release":"dev"}
```

It needs no sign-in, no origin check, does no simulation work and ignores the run limit. Other methods get a 405 JSON error. The endpoint is not part of the v1 contract.

## Verified release history

Signed-in clients can read `GET /api/changelog` on the Studio origin. Polling this endpoint never extends the 12-hour idle timeout. It returns the packaged JSON snapshot with `runtimeDigest` and newest-first `entries`. Responses include `Cache-Control: private, no-store` and `Vary: Cookie`. A missing or expired session gets 401 even when no update is available.

Use a same-origin fetch from Studio. The browser can omit `Origin` on a GET. If supplied, its authority must match `Host`. A supplied `Sec-Fetch-Site` must be `same-origin`, so direct address-bar navigation with `Sec-Fetch-Site: none` gets 403.

The service binds the snapshot in `web/.vite/release-history.json` to the release directory resolved at startup. The first entry's SHA must match `EMOTIONA_RELEASE`. Each request also checks that `current` still selects that directory and that the [activation helper](../../deploy/vps/README.md#before-enabling-release-updates) published the exact release ID, including the artifact number.

Missing or invalid history, an unverified release or a switch in progress returns 503 with `Retry-After`. Keep using the loaded build and retry later. A standalone development build has no activation marker. Public health remains available independently.

## Static files

These rules apply only when `EMOTIONA_STATIC_DIR` is set.

**Start.** The service reads `.vite/manifest.json` and `sign-in.html` once. It refuses to start with `invalid EMOTIONA_STATIC_DIR: ...` when the manifest is missing or unreadable, has no `sign-in.html` entry with `isEntry`, imports a chunk it does not define, or the page is missing. It also refuses to start with `invalid EMOTIONA_DATA_DIR: overlaps EMOTIONA_STATIC_DIR` when the two directories are the same or one is inside the other, after resolving symbolic links and `..`, so the account database can never be served as a file.

**The public set.** It holds the `sign-in.html` entry's `file`, `css` and `assets`, plus the same fields of every chunk in its `imports`, followed transitively. That covers the sign-in script, the shared chunk it imports, their CSS, fonts and the logo. `dynamicImports` are left out: a chunk loaded only on demand is not needed to show the sign-in page, and listing it could expose code the sign-in page never runs. A build whose sign-in page needs a dynamic chunk fails in the browser journeys, not silently in production. A path is public only when its decoded, normalized form (`/%61ssets`, `//assets` and `/./assets` all mean `/assets`) equals a path in the set exactly.

**Without a session** (no cookie, or one that is invalid, expired or disabled), for GET and HEAD:

- A public file is served as below, with the same immutable caching for everyone.
- Any other path under `/assets/` is a 404 with `Cache-Control: no-store`. Studio's script and CSS are never sent.
- Any other path, including `/`, `/workspace`, `/sign-in`, `/index.html`, `/overview.html` and `/targets.html`, is a 200 with the bytes of `sign-in.html`, `Cache-Control: no-store` and `Vary: Cookie`. The page's script then asks `GET /api/auth/me` and sends a signed-in visitor on to the page they asked for.

**With a session**, files are served as before, with `Vary: Cookie` added to pages. `/sign-in` still returns the sign-in page, whose script redirects.

**For everyone.**

- Every `/api` path stays with the API. Unknown API paths still return the JSON 404 error, or 401 without a session. This holds for `/%61pi`, `//api` and `/./api`, which mean the same path. A path such as `/apiary` is a client route.
- `/.vite/*`, including the build manifest and private release history, is a 404 for everyone.
- A file under `/assets/` is served with `Cache-Control: public, max-age=31536000, immutable`. A missing asset is a 404 with `no-store` and never falls back to the index page.
- Any other file is served with `Cache-Control: no-cache`.
- Any other path with GET or HEAD gets `index.html` with status 200, so deep links to client routes work.
- Other methods on these paths get a 405.

A request for a page or a Studio file looks up its session only when it carries the session cookie. Requests for the public set never touch the database. If the store fails during that lookup, the answer is a 500 `internal_error`, never a page.

## Run limit

Run generation, odds search, swap validation, comparison, export and replay share the `EMOTIONA_MAX_RUNS` limit. When every slot is busy, the service answers 503 with `Retry-After: 1` and the `service_busy` error. The client can wait and resend the same request. Plans bypass this limit.

Each calculation keeps its slot until it finishes, even if the client has gone.

## Shutdown

SIGTERM or Ctrl-C starts a drain. The service logs `draining`, stops accepting connections and lets in-flight requests finish. It then waits for every run to return its slot.

- A clean drain logs `drained` and exits with status 0.
- If the drain takes longer than `EMOTIONA_DRAIN_SECONDS`, the service logs `drain timed out` and exits with status 1. The limit counts from the signal.

Set the stop timeout of the process manager above `EMOTIONA_DRAIN_SECONDS`. Otherwise the manager kills the service before it can finish.
