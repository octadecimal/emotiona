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
| `EMOTIONA_DATA_DIR` | none, required | An existing directory. The service keeps its SQLite database, `accounts.sqlite3`, there and creates the file on first use (mode 0600 on Unix). The account commands need it too. |
| `EMOTIONA_ADDR` | `127.0.0.1:8080` | A socket address such as `0.0.0.0:8080` or `[::1]:8081`. |
| `EMOTIONA_STATIC_DIR` | unset | A directory that holds `index.html`. Unset serves the API only. |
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

Every `/api` path except `GET /api/health` and `POST /api/auth/login` needs a signed-in session. This includes `/api/v1/*`, `/api/auth/me`, `/api/auth/logout` and unknown `/api` paths, however they are spelled (`/%61pi`, `//api`, `/./api`). A request without a valid session gets 401 `unauthenticated`. The static shell (`/`, `/sign-in`, `/assets/*` and every other non-API GET) stays public because it holds no data. Studio shows only its sign-in screen until `GET /api/auth/me` succeeds.

| Endpoint | Behavior |
| --- | --- |
| `POST /api/auth/login` | Body exactly `{"username": "...", "password": "..."}`, at most 4 KiB. 200 returns `{"username","role"}` and sets the cookie. 400 `invalid_login` for any other body. 401 `invalid_credentials` for an unknown user, a wrong password or a disabled account, with identical bodies. 429 `too_many_attempts` with `Retry-After`. |
| `POST /api/auth/logout` | Ends the session. 204, and the cookie is cleared. |
| `GET /api/auth/me` | 200 with `{"username","role"}`. |

The cookie is `__Host-emotiona_session=<token>; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict`. It is cleared with an empty value and `Max-Age=0`. The token is 32 random bytes in base64url. Only its SHA-256 is stored. Auth responses carry `Cache-Control: no-store`.

A session ends after 12 hours without a request or 7 days after sign-in, and when its account is disabled. Activity is recorded at most once a minute.

**Unsafe methods.** Any method other than GET, HEAD and OPTIONS on an `/api` path other than health must carry exactly one `Origin` that is `http://` or `https://` plus the `Host` header's authority and nothing else, compared without regard to case. A `Sec-Fetch-Site` header, when present, must be `same-origin`. Otherwise the answer is 403 `forbidden_origin`. The body must then be `application/json`, or the answer is 415. A client that is not a browser sends the cookie and such an `Origin` itself.

**Attempt limit.** Failed sign-ins are counted in a sliding 900-second window: 5 per username (case-insensitive, unknown and invalid names included) and 20 per client address. A limited request answers 429 without checking the password. A success clears that username's failures. Counts are kept in memory and reset when the service restarts.

**Client address.** This is the TCP peer. When the peer is a loopback address, which is where `cloudflared` connects from, exactly one parsable `CF-Connecting-IP` header names the visitor instead. From any other peer the header is ignored.

**Local preview.** Chromium and Firefox accept `Secure` cookies on `http://127.0.0.1` and `http://localhost`, so sign-in works there without TLS. Safari does not. Use the HTTPS tailnet URL in Safari.

## Health

`GET /api/health` returns 200 with `Cache-Control: no-store` and this body.

```json
{"status":"ok","release":"dev"}
```

It needs no sign-in, no origin check, does no simulation work and ignores the run limit. Other methods get a 405 JSON error. The endpoint is not part of the v1 contract.

## Static files

These rules apply only when `EMOTIONA_STATIC_DIR` is set.

- Every `/api` path stays with the API. Unknown API paths still return the JSON 404 error. This holds for `/%61pi`, `//api` and `/./api`, which mean the same path. A path such as `/apiary` is a client route.
- A file under `/assets/` is served with `Cache-Control: public, max-age=31536000, immutable`. A missing asset is a 404 and never falls back to the index page.
- Any other file is served with `Cache-Control: no-cache`.
- Any other path with GET or HEAD gets `index.html` with status 200, so deep links to client routes work.
- Other methods on these paths get a 405.

## Run limit

Run generation, odds search and swap validation share the `EMOTIONA_MAX_RUNS` limit. When every slot is busy, the service answers 503 with `Retry-After: 1` and the `service_busy` error. The client can wait and resend the same request. Plans bypass this limit.

Each calculation keeps its slot until it finishes, even if the client has gone.

## Shutdown

SIGTERM or Ctrl-C starts a drain. The service logs `draining`, stops accepting connections and lets in-flight requests finish. It then waits for every run to return its slot.

- A clean drain logs `drained` and exits with status 0.
- If the drain takes longer than `EMOTIONA_DRAIN_SECONDS`, the service logs `drain timed out` and exits with status 1. The limit counts from the signal.

Set the stop timeout of the process manager above `EMOTIONA_DRAIN_SECONDS`. Otherwise the manager kills the service before it can finish.
