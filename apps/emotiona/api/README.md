# Emotiona service

One binary serves the built Studio, a health check, the [v1 API](../../../docs/emotiona/solar-ridge/service/README.md) and [v2 symbol calculations](#symbol-calculations) on one origin.

## Run it

```sh
EMOTIONA_DATA_DIR=/var/lib/emotiona cargo run --locked --release -p emotiona-api
```

The service logs one line to stderr when it is ready. It names the address, release, static directory, data directory and run limit.

## Environment

Only `EMOTIONA_DATA_DIR` is required. An invalid or missing value stops the service at start with an `invalid EMOTIONA_...` error, except where the table says otherwise. The chat's settings for tests and local previews are in its [guide](../../../scripts/chat/README.md).

| Variable | Default | Rules |
| --- | --- | --- |
| `EMOTIONA_DATA_DIR` | none, required | An existing directory that does not contain, and is not inside, `EMOTIONA_STATIC_DIR`. The service keeps its SQLite database, `accounts.sqlite3`, there and creates the file on first use (mode 0600 on Unix). The account commands need it too. |
| `EMOTIONA_ADDR` | `127.0.0.1:8080` | A socket address such as `0.0.0.0:8080` or `[::1]:8081`. |
| `EMOTIONA_STATIC_DIR` | unset | A built Studio: a directory that holds `index.html`, the public pages `sign-in.html`, `verify.html` and `connect.html`, and `.vite/manifest.json` (Vite's `build.manifest`) with an entry for each public page. Unset serves the API only. |
| `EMOTIONA_RELEASE` | `dev` | Any non-empty UTF-8 text. It is reported by the health endpoint. |
| `EMOTIONA_MAX_RUNS` | one less than the CPU count, at least 1 | A positive integer. |
| `EMOTIONA_DRAIN_SECONDS` | `10` | A positive integer. |
| `EMOTIONA_GENERATION_DRIVER` | unset | Set to `seed-stub-v1` on a loopback listener to allow synthetic jobs in a test installation. |
| `EMOTIONA_KEY_ENCRYPTION_SECRET` | unset | 64 lowercase hex digits, which encrypt the members' [OpenRouter keys](#openrouter-keys). Without it, or with an invalid value, connecting OpenRouter is off and everything else works. The log says when the value is invalid, and never shows it. |
| `EMOTIONA_CHAT_WORKER_URL` | unset | The address of the owner's [chat worker](../chat-worker/README.md), such as `http://127.0.0.1:43190`. |
| `EMOTIONA_CHAT_WORKER_SECRET` | unset | The worker's secret. The subscription is off unless both are set. An invalid value turns it off with a log line and does not stop the service. |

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

Every `/api` path except `GET /api/health` and `POST /api/auth/login` needs a signed-in session. This includes `/api/v1/*`, `/api/auth/me`, `/api/auth/logout` and unknown `/api` paths, however they are spelled (`/%61pi`, `//api`, `/./api`). A request without a valid session gets 401 `unauthenticated`. Studio's own pages and code need a session too. The [public pages](#static-files), their dependencies, and the install resources are public. See [Static files](#static-files).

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

## OpenRouter keys

An account that is offered the chat can connect its own OpenRouter account. Studio opens OpenRouter in a new tab, and OpenRouter returns to the public page `/connect/openrouter`. That page removes the code from its address and posts it to `finish`, because the browser sends no `SameSite=Strict` cookie with the return itself. The service exchanges the code for a key and stores it encrypted.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/studio/chat/openrouter` | 200 with `{"available", "connected", "attempt"}`. `available` says whether this account can start to connect, and `connected` whether it has a readable key. `attempt` is `none`, `waiting`, `connected`, `refused`, `failed` or `expired`. |
| `POST /api/studio/chat/openrouter/start` | Body `{}`. 200 returns the `{"url"}` to open. It returns to the origin of this request, and starts with a 5 USD limit and a life of 90 days, which the member can change at OpenRouter. An earlier attempt of the account ends. |
| `POST /api/studio/chat/openrouter/finish` | Body exactly `{"code", "state"}`, each text or null, from the return page. 200 returns `{"result"}`: `connected`, `refused` (it came back without a code), `failed` (OpenRouter gave no usable key within 20 seconds) or `ended` (the return belongs to no attempt of this account that is waiting). A `state` must be that attempt's, and may be missing only when the code is too. |
| `POST /api/studio/chat/openrouter/cancel` | Body `{}`. Ends the attempt, and returns the same body as the GET. A later return is refused. |
| `POST /api/studio/chat/openrouter/disconnect` | Body `{}`. Deletes the key at once and ends the attempt. Returns the same body as the GET. The key itself lasts until it expires or the member deletes it at OpenRouter. |

- `start` and `finish` answer 403 `chat_not_offered` to an account that isn't offered the chat, and 409 `connecting_off` without an encryption secret.
- Each account has one attempt, in memory. It accepts one code, within 10 minutes, and only from the account that started it. A restart ends it, and so does anything that raises the account's [credential version](#account-management).
- A key is encrypted with XChaCha20-Poly1305 and bound to its account. A key that can't be read, because the secret changed or the row was moved, counts as not connected.
- Disabling an account or resetting its password deletes its key.
- No response, page, log line or browser storage holds a key. The log has one line for each return, with the account and the result.
- The keys are in a table that older releases ignore. An older release that disables an account or resets its password leaves the key in place.

### Replies through OpenRouter

With `EMOTIONA_KEY_ENCRYPTION_SECRET` set, `GET /api/studio/chat` lists `openrouter` as a source of every account that is offered the chat, `not-connected` until it has a key. A message that names it goes to that account's OpenRouter with that account's key. Nothing is ever sent to another source, account or model instead.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/studio/chat/openrouter/models` | 200 with `{"defaultModel", "addedCharacters", "models"}`: the models that can answer, newest first. Each is `{"id", "name", "free", "promptPrice", "completionPrice", "requestPrice"}`, with prices as decimal text in USD: the most that one token in, one token out and one request can cost. `defaultModel` is `openai/gpt-6.1-terra`, or the newest free one while that isn't among them, or null. `addedCharacters` is what the service adds to each message, for a cost estimate. 503 `openrouter_unavailable` when the list can't be read. |
| `GET /api/studio/chat/openrouter/settings` | 200 with `{"model", "privateOnly"}`. A null `model` means that the account never chose, so the default at the time answers each message. A chosen model is never replaced, the default included. |
| `POST /api/studio/chat/openrouter/settings` | Body exactly those two fields. Stores them and returns them. The model is only checked to look like an id, so a setting can be saved while OpenRouter is down. |

- Both answer 403 and 409 like `start`. Neither needs a connected key.
- The default model is paid from the account's own credit. In the chat's evaluation it handled 26 of 27 requests for about 0.001 USD each, and the newest free model handled 8.
- The settings belong to the account and stay when it disconnects, so connecting again never turns private models off. They are in a table that older releases ignore.
- OpenRouter's public [model list](https://openrouter.ai/docs/guides/overview/models) is read without a key and kept in memory for five minutes. A model is offered when it takes text, writes only text, supports `structured_outputs` and `max_tokens`, and has room for the largest message and 16,384 tokens of reply. Routers are left out, because they answer with another model.
- A shown price is the highest that a message can meet. One token in counts prompt caching, which some providers do unasked, and one token out counts thinking. Prices that depend on the time of day or on a size that a message can reach count too. Pictures, sound, web searches and hour-long caches are ignored, because a message causes none: it also turns off the web search that an account can have on for every request. A model is left out when a part of its price isn't known, or when it sells searches of its own (`web_search_options`).
- The list has the prices of one provider for each model. A message carries the shown prices as its [`max_price`](https://openrouter.ai/docs/guides/routing/provider-selection), so a dearer provider never answers it.
- The key and the settings are read last, after the list. A change during a slow list counts, and a message never leaves with a key that was removed meanwhile.
- A request asks for the strict [reply format](https://openrouter.ai/docs/guides/features/structured-outputs) and only for [providers](https://openrouter.ai/docs/guides/routing/provider-selection) that support it. With `privateOnly` it also asks only for providers that don't store or train on messages. That holds for the default model too: without such a provider the answer is `no-private-provider`, and no other model is asked.
- The reply is passed on unchecked, even when it ignores the format. Studio judges it. The cost is what OpenRouter reports it charged, and is null when it reports none.
- A model has 60 seconds. Cancelling a message closes the connection to OpenRouter, which may still charge for the reply: it documents an end to charges only for [streamed](https://openrouter.ai/docs/api_reference/streaming) replies.
- When OpenRouter refuses, the log has only the number of its error.

| OpenRouter's [answer](https://openrouter.ai/docs/api_reference/errors-and-debugging) | The chat's error |
| --- | --- |
| 401 | `key-rejected` |
| 402, or 403 for the key's limit or a budget | `no-credit` |
| 429 that names `free-models-per-day`, or for a free model without a named limit and with a [reset](https://openrouter.ai/docs/api_reference/limits) over two minutes away | `daily-limit` with `resetsAt` when known |
| Any other 429, 529, 402 while earlier costs settle, or 503 for an overloaded provider | `model-busy` with `Retry-After` when known |
| 404, or 503 because no provider meets the request | `no-private-provider` with `privateOnly` or when the account's data policy rules them out, and otherwise `format-unsupported` |
| 400 or 422 | `too-large` for a message that is too long, and otherwise `format-unsupported` |
| 408, 504, 524 or no answer in time | `timed-out` |
| 5xx, no connection or an unreadable answer | `outage` |
| Any other refusal | `failed` |

A refusal of the model or the request reads the list again first: a model that is no longer listed is `model-gone`. When the default model isn't offered and no free one can stand in, the error is `no-free-model`.

## Durable generation jobs

Production runs `lines-generation-v1` and `lines-optimizer-v1` in the same durable job queue. Live Generation controls are tracked in [Generation Slice 4](../../../docs/plans/studio-generation.md#slice-4-live-generation).

| Endpoint | Behavior |
| --- | --- |
| `POST /api/generation/jobs` | Queues work and returns 202 with the job's current state. Supply v1 input as shown below. |
| `GET /api/generation/jobs/{id}` | Reads `id`, `state`, `inputDigest`, `snapshotHash`, `seedCount`, `cursor`, `expiresAt` and `failure`. |
| `GET /api/generation/jobs/{id}/input` | Reads the immutable canonical executable input, with the SHA-256 of the response bytes in `ETag`. |
| `GET /api/generation/jobs/{id}/result` | Reads the immutable terminal report, including partial pools produced at seed or retention exhaustion. Uses the same digest convention. |
| `GET /api/generation/jobs/{id}/progress` | Builds a pool report from the latest committed real-generation checkpoint, including after pause or cancellation. `per-bucket` jobs return a slim summary without per-outcome fingerprints or per-seed/pattern weight maps; legacy `global-limit` jobs keep full `outcomes`. Each `per-bucket` bucket also lists its newest kept seeds in `latestKept`: up to eight, newest first, with `ordinal`, `seedTag`, `payout` and a `split` of the payout into `base` and `feature`. The lists add at most 1.4 MB, for 1,024 payouts. |
| `GET /api/generation/jobs/{id}/trace/{ordinal}` | Replays one retained ordinal to return the complete credited round. The result is bound to the job's evaluator, stream, math and cap. Returns 500 `response_too_large` if the complete response exceeds 8 MiB. Only that round is played, never the search around it. When every run slot is busy, including with this job's own batch, the request waits its turn for up to 30 seconds. At most eight replays wait; any more return 429 `job_capacity`. |
| `GET /api/generation/jobs/{id}/kept-seeds` | Returns `latestKept` for every payout of a finished job, with the `resultDigest` it belongs to. It returns 404 until there is a result. Award splits are kept out of `result`, because archives record that document's digest and exports require a rebuilt result to match it byte for byte. Results saved before splits existed are covered too. |
| `GET /api/generation/jobs/{id}/compatible` | Lists the owner's other unexpired terminal runs with committed ranges under the same round, evaluator, stream, math and cap. |
| `POST /api/generation/jobs/{id}/pause` | Takes `{"owner":"<username>"}` and freezes the committed cursor until resume. |
| `POST /api/generation/jobs/{id}/resume` | Takes the same body and allows a paused real run to claim the next batch. |
| `POST /api/generation/jobs/{id}/cancel` | Takes the same body and terminates active work at the committed cursor. Repeat the request safely and use `progress` for its remaining evidence. |
| `POST /api/generation/jobs/{id}/retry` | Takes `owner` and a fresh `id` to continue an incomplete terminal run from its checkpoint. Supply a larger `seedBudget` to try additional seeds when the source exhausted its budget. |
| `POST /api/generation/jobs/{id}/extend` | Takes `owner`, a fresh `id`, a `seedBudget` and optional `maxRetained`. At least one limit must grow. Returns a linked job and leaves the source artifacts available through their expiry. |
| `POST /api/generation/jobs/{id}/reclassify` | Takes `owner`, a fresh `id`, the expected `mathHash` and a new `plan` with the same cap. Classifies the source run's completed positions by replay, so a seed that previously had zero target weight can enter the new pool. |

Use the same sign-in and same-origin rules as the other private APIs. An ID is 32 lowercase hexadecimal digits generated by the client, scoped to the signed-in account. Reusing it with different frozen math, target identity, or settings gives 409 through expiry. A mutation's `owner` must match the signed-in username. Missing, expired and cross-account jobs and artifacts all return 404. Queued, running and paused jobs have no expiry. Terminal jobs and their artifacts expire together after 24 hours. Every response is private and carries `Cache-Control: private, no-store`.

After a lost submission response, look up the original ID with `GET /api/generation/jobs/{id}`. This lookup uses no input resolution budget. If the job returns 404 while signed in as its owner, retry the same ID with the same effective input. Every submission that reaches input resolution counts toward the per-minute budget, including retries. A matching retry returns the existing job even when the queue or worker batch budget is full, provided the request can still acquire a run slot and resolve its input. If the retry gets 429 with `input_budget` in `error.path`, look up the job by ID or retry after the next UTC minute begins.

Free Spins rounds that reach the step limit consume one seed attempt during evidence probes and discovery. The job cursor and `pool.searched` include these attempts. Progress and result reports include `pool.unclassifiedAttempts` when the count is positive. Only completed rounds can supply payout coverage, and a trace request for an unclassified ordinal returns 404. Direct replay via `POST /api/studio/seeded-round` returns 422 `round_step_limit` for a step-limited round and 500 `response_too_large` when the ledger exceeds the 8 MiB response limit.

#### Free Spins test scenarios

Signed-in Studio members can send `POST /api/studio/feature-test` with the
same request fields as seeded replay. Send an evaluator 5 Lines `draft`, a
32-byte `seed` array, and `rules` with a `stepLimit` from 1 through 4,096
and a positive exact `cap` string or `null`.

The seed supplies the normal draws. The scenario forces feature entry and
one retrigger on the last originally awarded spin. It suppresses other
retriggers and respects the cap and step limit. A completed response contains
`kind: "forced-final-spin"` and an ordered `events` array. Send
`includeExecutionEvidence: true` to receive the applied `rules`. Explicit
maximum return policies always include `rules` and `maximumReturn` evidence.
The scenario carries no seeded replay identity and cannot supply retained outcomes or generation
evidence. Use `POST /api/studio/seeded-round` to replay the same draft without
forcing triggers.

For explicit maximum return policies, round totals, running totals, raw awards
and credited awards are exact unsigned 128-bit decimal strings. Natural analysis
and samples retain awards above the unsigned 64-bit allocation key range in
their statistics. Weighted draws use eligible allocation keys and keep the raw
award alongside the credited payout. A natural-limit return beyond the
allocation key range cannot supply probability to an allocation bucket.

The service applies its shared run slots, 64 KiB request limit and 8 MiB
response limit. Oversized requests return 413. Invalid input and exhausted
step budgets return 422 without events. An oversized ledger returns 500
`response_too_large`.


A request for a real 2× pool that deliberately stops one seed short can use this body after signing in as `test`.

```json
{
  "version": 1,
  "driver": "lines-generation-v1",
  "owner": "test",
  "id": "00000000000000000000000000000001",
  "draft": {
    "version": 1,
    "evaluatorVersion": 1,
    "streamVersion": 1,
    "id": "demo",
    "modeId": "base",
    "modes": [
      {
        "id": "base",
        "symbols": ["A"],
        "strips": [["A"], ["A"], ["A"], ["A"], ["A"]],
        "lines": [{"id": "middle", "rows": [1, 1, 1, 1, 1]}],
        "awards": [{"symbolId": "A", "count": 5, "amount": ["2"], "quantize": "exact"}]
      }
    ]
  },
  "plan": {
    "cap": "5000000",
    "exacts": [
      {
        "payout": "2000000",
        "probability": {"numerator": "1", "denominator": "1"},
        "minima": {"distinctSeeds": 2}
      }
    ],
    "ranges": []
  },
  "settings": {
    "seedPrefix": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    "seedBudget": 1,
    "evidenceSeeds": 0,
    "enumerationLimit": 1,
    "maxRetained": 1
  }
}
```

The example returns `failed` with `failure: "seed_budget"`. Its result assigns the full 2× mass and reports one missing distinct seed. Extend it with `seedBudget: 2` and `maxRetained: 2`. The new run starts at cursor 1 and succeeds with ordinals 0 and 1. The run hash changes and the plan hash stays the same. Signing out, refreshing or changing the password leaves the job running for its owner.

To use a named revision, replace `draft` with `revision: {gameId, revisionId, mathHash}` from the revision API. Generation requires ownership of the named revision. The queued input carries canonical math and continues to be recoverable independently of the workspace or revision. The Lines target ledger uses millionths of the wager for amounts, and exact numerator/denominator pairs for probabilities, RTP and hit rate. A plan that cannot be frozen returns 422 with the feasibility blockers.

The synthetic driver is for local queue tests. With `EMOTIONA_GENERATION_DRIVER=seed-stub-v1`, omit `driver` or send `"driver": "seed-stub-v1"` and use settings `{"firstSeed":8,"seedCount":130,"retainModulo":4}` without a plan. This visits ascending seed numbers and retains multiples of four. Production denies those submissions and skips persisted synthetic jobs. Synthetic jobs have separate queue, row and storage limits and share work rate limits with real jobs when enabled.

Jobs use the accounts SQLite database and dedicated tables. Claims are debited before work, including interrupted attempts. A worker runs up to 4,096 new seed visits per batch for `per-bucket` `lines-generation-v1` jobs and up to 64 for legacy `global-limit`, `lines-optimizer-v1`, and `seed-stub-v1` jobs, with a 30-second lease. An expired lease permits recovery from the last committed cursor. The fence and owner check must still pass to write the next cursor, retained IDs and final artifact. Disabling the owner prevents publication. A worker finishes the job with `work_limit` after its normal allowance plus four interrupted batches, or with `invalid_checkpoint` if persisted inputs or checkpoint bytes fail verification. Pausing an unexpired lease preserves the per-job crash allowance. Account and installation work debits still apply.

| Limit | Per owner | Per installation |
| --- | ---: | ---: |
| Queued, running or paused jobs | 4 | 32 |
| Active worker leases | 1 | 2 |
| Retained job rows, including active jobs | 64 | 512 |
| Reserved job payload | 64 MiB | 512 MiB |
| Input resolutions per UTC minute | 32 | 128 |
| Worker batches per UTC minute | 256 | 1024 |

The original Lines authoring document limit is 256 KiB. The job envelope is capped at 272 KiB. `lines-generation-v1` jobs with `retentionPolicy: "per-bucket"` allow up to 500,000 positions and 10,000 retained outcomes (legacy `global-limit` keeps 4,096 positions), plus 64 initial evidence seeds and 10,000 enumerated combinations, subject to the storage reservation. Saturated early-stop runs with unmet diversity minima end `failed` with `retained_outcomes` (whereas runs that exhaust `seedBudget` without saturating end `failed` with `seed_budget`). Per-bucket rescans for reclassify and cap-changing extend re-enter the durable queue from ordinal 0 in 4,096-seed batches under normal per-owner work-rate budgets. Reservations cover canonical inputs, replay fingerprints, checkpoints and pool results. Full traces are replayed from seed and verified on demand. A write larger than its reservation preserves the previous checkpoint and terminates with `storage_limit`. Expired rows free reservations and SQLite can reuse their pages. Enqueue returns 429 `job_capacity` (or 413 for oversized input) with the limiting resource. A temporarily exhausted worker rate leaves admitted work pending until the next window.

### Consumer handoff

- **Generation 4** can poll the inexpensive status route and reconcile the newer cursor on reconnect. Read `progress` for the provisional pool and keep the previous result visible during extension. Report pause, resume, cancel, and worker failure from status. Seek recorded replay through trace ordinals independently of the live cursor.
- **Analysis** can group the result's buckets and outcome fingerprints by exact payout, grid, pattern or experience. A nonzero `pool.missingProbability` is unassigned mass. Coverage and `pool.shortfalls` are separate measures.
- **Export** can use the canonical input, report allocation and pool as starting evidence. Verify plan and run hashes, versioned replay, exact assigned mass, readiness and mandatory diversity independently before export. Terminal reports can contain incomplete evidence.
- **Experiments** owns naming and copying revisions. Use the scoped revision reference at submission, then retain the job ID, input digest and result digest as provenance. Copying workspace material does not transfer access to an owner-private job. Retention of jobs stays independent of saved revisions.

## Routes Studio no longer calls

Studio 0.x is retired. These routes have no caller in Studio now. They stay, documented and tested, because the results they serve still exist and they share storage and handlers with operations that Studio uses:

- every `/api/v1/*`, `/api/v2/*` and `/api/v3/*` route
- on `POST /api/games`, the operations `open`, `recent`, `saveDraft`, `setSelection`, `run`, `appendRun`, `replaceSwaps`, `copyRun`, `copyConflict` and `position`
- on the same route, `list` with the `public` scope

## Saved games

Studio uses the games API for personal work. It follows the same session, origin and JSON rules as [Sign-in](#sign-in). To try it, sign in, then use the same browser session for these requests. Use synthetic data when testing.

1. Send `GET /api/games`. Keep the returned `context` with the open workspace. It identifies the opening account. If another tab signs in as someone else, stop saving and verify the account before resuming.
2. Send `POST /api/games` with the following body, replacing `<context>` with that value. Pick a fresh operation ID each time you start a new game.

   ```json
   {
     "version": 1,
     "context": "<context>",
     "operation": {
       "type": "create",
       "operationId": "example-create-1",
       "title": "Practice",
       "visibility": "private"
     }
   }
   ```

3. Keep the server's `gameId`, `contentRevision` and `visibilityRevision`. Repeat the exact request to simulate a lost response. You should receive the same ID and revisions. Changing the title while reusing that operation ID should return 409.
4. Keep the envelope and replace `operation` with `{"type":"open","gameId":"<gameId>"}`. This records a recent open. Try the same operation as a second member using their own context. A private game and a missing game both return 404, even for root.
5. As the owner, try the operation below on the new game. Expect content revision 2. Repeat with a fresh operation ID but the same expected revision and expect 409. Use `detail` with the game ID to check the stored draft without recording an open.

   ```json
   {
     "type": "saveDraft",
     "operationId": "example-edit-1",
     "gameId": "<gameId>",
     "expectedContentRevision": 1,
     "model": "solar-ridge",
     "draft": { "version": 1, "raw": "3." }
   }
   ```

### Operation reference

| Operation | What to send and expect |
| --- | --- |
| `create` | Send a title and operation ID. Visibility defaults to `public`. The server assigns the ID. No other member can see a game until it has a completed run. |
| `list` | Choose `scope` of `owned` or `public` (other members' games). Optionally supply `search` for title or owner, `limit` and the previous page's cursor as `after`. |
| `open`, `detail`, `recent` | Send `gameId` to open or inspect a game. Send only `type` for up to three accessible recent games. |
| `saveDraft`, `setSelection` | Send an operation ID, game ID and expected content revision. A draft object replaces just one model's draft. Send `null` to remove it. Selection uses `activeModel`, `view` (`targets` or `run`) and `selectedRunId`. |
| `setVisibility` | Send an operation ID, game ID, `visibility` and `expectedVisibilityRevision`. Making a game public also requires `expectedContentRevision`. Review the current audience before retrying a conflict. Making it private can proceed during a content conflict. |
| `runs`, `run` | Send a game ID and the owner's `contentRevision` or visitor's `publicRevision` as `expectedRevision`. For the next page, send `nextOrdinal` as `afterOrdinal` and keep the same revision. For a single result, send `runId`. |
| `appendRun`, `replaceSwaps` | Send an operation ID, game ID, run ID, expected content revision and expected audience. Append selects the new run. Replacing swaps leaves the original spec intact. |
| `copyRun` | Copy one verified public result into a new game. Send an operation ID, game ID, run ID and expected revision. Choose a title and visibility. Visibility defaults to `public`. |
| `copyConflict` | As the owner, send an operation ID, game ID, `baseContentRevision` and ordered `changes` to save the local version as a new private game. |
| `position` | Record the reader's `selectedRunId` for a `gameId` without changing the owner's selection. |

### Save and restore a v1 run

Continuing the private game example above, send this operation in the same envelope. Use a fresh lowercase UUIDv4 for each appended run. The server derives the result, summary, checks, fingerprint and digest of the edited sampling order.

```json
{
  "type": "appendRun",
  "operationId": "example-run-1",
  "gameId": "<gameId>",
  "runId": "6d21c630-6bef-47cc-a478-c4bbc1a8c7ad",
  "expectedContentRevision": 2,
  "expectedAudience": { "visibility": "private", "visibilityRevision": 1 },
  "origin": "generated",
  "spec": {
    "seed": 48291,
    "budget": 110000,
    "poolSize": 100000,
    "rtpPercent": 96,
    "hitPercent": 30,
    "volatility": "medium",
    "quotas": { "mode": "fitted" },
    "thresholds": [0.776, 0.87, 0.931, 0.969, 0.986, 0.995, 0.9986, 0.9997, 1]
  }
}
```

1. Expect revision 3. Inspect `detail` to see the selected run under `working.selectedRunId`. Use `runs` for summaries and `run` for the selected result. This diagnostic is 5,442 seeds short of its target.
2. Send `replaceSwaps` with the same game, run and audience, a new operation ID, `expectedContentRevision` of 3 and `swaps` of `[{"retainedSeed":48293,"replacementSeed":138402}]`. Omit `origin` and `spec`. Each replacement takes the retained seed's exact slot. To undo, send the previous list, here `[]`, with a fresh operation ID and the latest revision.
3. To add a variant, use `origin` of `variant` with its own spec and a `sourceRunId` in this game. To add a replay, use `origin` of `replay` with the complete [v1 bundle](../../../docs/emotiona/solar-ridge/service/README.md#export-and-replay) as `bundle` in place of `spec`. The game ID must match. The service verifies the exact seed order supplied by the file.

When `availability` is `available`, use the returned `run` for Playback. Apply the ordered `swaps` to its original shuffle for the edited pool. The server checks `evidence.editedOrderDigest` against SHA-256 of those edited seed IDs in sampling order, each encoded as a little-endian unsigned 32-bit integer.

A damaged summary can be `null` on a page. When a version is unsupported or the evidence fails verification, `run` returns `availability` of `unavailable` with just the game ID, revision, run ID and ordinal. Show the unavailable entry and let the member open other results. Edits and single-run copies of that entry fail with `game_run_unavailable`. Keep the stored record. On a stale page or result, refresh the snapshot before reading further. Regeneration shares the calculation service's run limit. For `service_busy`, wait for `Retry-After` and retry the same request.

### Save and restore a symbol run

Keep the games envelope at version 1. Check for `symbolDraftVersion: 1` in `GET /api/games` before saving symbol work. Without that capability, keep new symbol work in the tab and warn before leaving. Save each model's draft separately under `solar-ridge` or `symbols`. Use the same keys for `activeModel`. Drafts belong to the owner and can contain invalid field text. Plan again before generating.

For a generated symbol run, add `"model": "symbols"` to the `appendRun` operation above and use the original [v2 run request](../../../docs/emotiona/symbol-model/v2/README.md) as `spec`. Include all algorithm versions, presentation fields, exact counts and any frozen `fitBasis`. A variant also needs its immediate same-game `sourceRunId`. Send `model` again on `replaceSwaps`, with the complete ordered list. Keep the existing v1 operation shapes for fixed payouts. Imported v2 files remain temporary.

Symbol summaries and hydrated runs carry `model: "symbols"`, `schemaVersion: 2` and `engineVersion: 2`. The service verifies the v2 fingerprint, all five checks and digests of the submitted spec, regenerated plan and edited seed order. The order digest uses SHA-256 over big-endian unsigned 32-bit seed IDs. Use the original run for Playback and the edited order for membership. Treat unfamiliar versions as unavailable and preserve them during recovery.

### Copy a result or recover local work

**Copy run** gives a visitor a new game with fresh game and run IDs, the chosen run's submitted settings and its swaps. Use the selected run's `spec` as the initial settings. No other history, source link or owner's draft travels with it. Offer the same visibility choice as New game with Public preselected. Making the original private stops new visitors from reading it. It cannot recall copies already made.

**Save as private copy** preserves the owner's version at the last acknowledged content revision. Send the unacknowledged changes in order, referring to runs by their IDs in the local version. The service restores even the runs the tab never fetched from that revision. It remaps references and publishes the new private game only when the entire request succeeds. Keep the local version until the receipt arrives. On a timeout, reuse the same operation ID and exact serialized operation. Never substitute the latest server revision or drop pending changes to make the request fit.

The outer request identifies the source game and base. Each entry in `changes` contains just the payload of `saveDraft`, `setSelection`, `appendRun` or `replaceSwaps`. For example, if another device edits the game after revision 3, this operation recovers the original run with a pending draft and the Targets view.

```json
{
  "type": "copyConflict",
  "operationId": "example-recovery-1",
  "gameId": "<gameId>",
  "baseContentRevision": 3,
  "title": "Practice recovery",
  "changes": [
    { "type": "saveDraft", "model": "solar-ridge", "draft": { "version": 1, "raw": "4." } },
    { "type": "setSelection", "activeModel": "solar-ridge", "view": "targets", "selectedRunId": "6d21c630-6bef-47cc-a478-c4bbc1a8c7ad" }
  ]
}
```

### Limits and retries

Requests are limited to 64 KiB plus up to 8 MiB total for embedded replay bundles. Responses are limited to 256 KiB except for a hydrated run, which can use up to 8 MiB. A recovery request can include up to 256 changes, of which up to 16 can append runs or replace swaps. On `game_recovery_limit`, keep the local work available. Coalesce only changes that are fully superseded.

A title or search term can contain up to 512 UTF-8 bytes. Operation IDs and model keys use 1 to 64 ASCII letters, digits, dots, hyphens or underscores. A page holds up to 20 items. Each member can keep 4,096 games. A game can hold 4,096 runs and eight model drafts. A symbol draft can use up to 60 KiB of encoded JSON and other drafts up to 16 KiB each. A completed record allows 4 KiB for its summary, 16 KiB for evidence and 64 KiB for swaps. A fixed spec can use up to 16 KiB. A symbol spec must fit in the 64 KiB request with its operation and envelope. Reaching a limit never evicts earlier work.

If a request times out, retry the identical operation with its original ID. Its receipt describes the original save, which may be older than the current state. For a 409, inspect the error code before doing anything else. `game_revision_conflict` means local content is stale. `game_audience_changed` includes the current audience. `operation_id_reused` means the request differs from the acknowledged one. `account_context_changed` means the current account does not match the workspace.

### Upgrade and recovery

The database holds workspace records alongside accounts in `accounts.sqlite3`. Only account migrations change SQLite's `user_version`. The history tables have a separate version and leave `workspace_schema` at 1. Startup installs history transactionally before serving requests. For existing games the earliest recoverable snapshot is the content revision at migration. Earlier revisions cannot be reconstructed.

Keep each content change and its revision bump in one transaction. Write the changed records first, then increment the revision once. The history triggers rely on this order so they also record edits made by the previous service during a rollback. Back up the database as a unit. Rolling back the service binary should preserve the current database and any intervening account and game writes.

## Health

`GET /api/health` returns 200 with `Cache-Control: no-store` and this body.

```json
{"status":"ok","release":"dev"}
```

It needs no sign-in, no origin check, does no simulation work and ignores the run limit. Other methods get a 405 JSON error. The endpoint is not part of the v1 contract.

## Verified release history

Signed-in clients can read `GET /api/changelog` on the Studio origin. Polling this endpoint never extends the 12-hour idle timeout. It returns the packaged JSON snapshot with `runtimeDigest` and newest-first `entries`. Responses include `Cache-Control: private, no-store` and `Vary: Cookie`. A missing or expired session gets 401 even when no update is available.

Use a same-origin fetch from Studio. The browser can omit `Origin` on a GET. If supplied, its authority must match `Host`. A supplied `Sec-Fetch-Site` must be `same-origin`, so direct address-bar navigation with `Sec-Fetch-Site: none` gets 403.

The service binds the snapshot in `web/.vite/release-history.json` to the release directory resolved at startup. The first entry's SHA must match `EMOTIONA_RELEASE`. Each request also checks that `current` still selects that directory and that the [activation helper](../../../deploy/vps/README.md#before-enabling-release-updates) published the exact release ID, including the artifact number.

Missing or invalid history, an unverified release or a switch in progress returns 503 with `Retry-After`. Keep using the loaded build and retry later. A standalone development build has no activation marker. Public health remains available independently.

## Static files

These rules apply only when `EMOTIONA_STATIC_DIR` is set.

**Start.** The service reads `.vite/manifest.json` and the public pages once: `sign-in.html`, `verify.html` and `connect.html`. It refuses to start with `invalid EMOTIONA_STATIC_DIR: ...` when the manifest is missing or unreadable, lacks an entry with `isEntry` for a public page, imports a chunk it does not define, or a public page is missing. It also refuses to start with `invalid EMOTIONA_DATA_DIR: overlaps EMOTIONA_STATIC_DIR` when the two directories are the same or one is inside the other, after resolving symbolic links and `..`, so the account database can never be served as a file.

**The public set.** It holds the `file`, `css` and `assets` of the public pages' entries, plus the same fields of every chunk in their `imports`, followed transitively. That covers their scripts, the shared chunks these import, their CSS, fonts and the logo. The install resources `/manifest.webmanifest`, `/emotiona-192.png`, `/emotiona-512.png`, `/emotiona-maskable-512.png` and `/emotiona-touch-192.png` are also public. `dynamicImports` are left out: a chunk loaded only on demand is not needed to show a public page, and listing it could expose code the page never runs. A build whose public page needs a dynamic chunk fails in the browser journeys, not silently in production. A path is public only when its decoded, normalized form (`/%61ssets`, `//assets` and `/./assets` all mean `/assets`) equals a path in the set exactly.

**The other public pages.** `/verify` is `verify.html` with `Cache-Control: no-cache`. `/connect/openrouter` is `connect.html` with `Cache-Control: no-store`, because its address can hold a sign-in code. Both are the same with and without a session.

**Without a session** (no cookie, or one that is invalid, expired or disabled), for GET and HEAD:

- A public file is served as below, with the same caching for everyone.
- Any other path under `/assets/` is a 404 with `Cache-Control: no-store`. Studio's script and CSS are never sent.
- Any other path, including `/`, `/workspace`, `/sign-in` and `/index.html`, is a 200 with the bytes of `sign-in.html`, `Cache-Control: no-store` and `Vary: Cookie`. The page's script then asks `GET /api/auth/me` and sends a signed-in visitor on to the page they asked for.

**With a session**, files are served as before, with `Vary: Cookie` added to pages. `/sign-in` still returns the sign-in page, whose script redirects.

**For everyone.**

- Every `/api` path stays with the API. Unknown API paths still return the JSON 404 error, or 401 without a session. This holds for `/%61pi`, `//api` and `/./api`, which mean the same path. A path such as `/apiary` is a client route.
- `/.vite/*`, including the build manifest and private release history, is a 404 for everyone.
- A file under `/assets/` is served with `Cache-Control: public, max-age=31536000, immutable`. A missing asset is a 404 with `no-store` and never falls back to the index page.
- The unversioned install resources use `Cache-Control: no-cache`; if missing they return 404 rather than the index page.
- Any other file is served with `Cache-Control: no-cache`.
- Any other path with GET or HEAD gets `index.html` with status 200, so deep links to client routes work.
- Other methods on these paths get a 405.

A request for a page or a Studio file looks up its session only when it carries the session cookie. Requests for the public set never touch the database. If the store fails during that lookup, the answer is a 500 `internal_error`, never a page.

## Symbol calculations

These stateless routes use the same [session and origin checks](#sign-in) as v1. Ordinary requests allow 64 KiB and responses allow 8 MiB. A [symbol file](../../../docs/emotiona/symbol-model/v2/README.md#files-and-math-identity) can use up to 16 MiB as the export response or replay request.

| POST route | Request | Result |
| --- | --- | --- |
| `/api/v2/forecast` | Just `versions` and `model` | Exact or sampled odds and exact expected RTP, even while the draft targets or quotas need repair |
| `/api/v2/plan` | A complete `RunSpec` | Forecast, resolved quotas, supply estimate and projected checks |
| `/api/v2/runs` | The same `RunSpec` | The same plan, full draw history, shuffled retained seeds and observed checks |
| `/api/v2/export` | `gameId`, `title`, the submitted `spec` and ordered `swaps` | A version 2 pool if all five checks pass, otherwise a diagnostic |
| `/api/v2/replay` | The complete version 2 file as the request body | The verified inputs, fingerprint and regenerated run before swaps |
| `/api/v2/detail` | The original `spec` and one in-budget `seed` | Row-major symbol IDs, winning cells and tiers, component awards, stake count and exact return |
| `/api/v2/swaps` | The original `spec` and the complete ordered `swaps` list | Edited shuffled seed IDs and the v2 fingerprint |
| `/api/v2/search` | An unedited `RunSpec` with at least as many draws as pool places | Trial weights, the source and rechecked finalists, and a selected spec for separate generation |
| `/api/v2/compare` | `active` and `baseline`, each with an `apiVersion` (1 or 2), `gameId`, original `spec` and ordered `swaps` | Exact return keys, aligned counts, quotas and deficits, estimated and observed fill, RTP changes and shared seed IDs as a count and percentage |

Each swap replaces a currently retained seed with a discarded seed of the same exact return in the same slot. An invalid pair rejects the entire request and points to the first bad pair. Omit the last pair to undo it or send an empty list to recover the original order and fingerprint. Playback still uses the original draw history.

To replay an edited run, send the `export-edited` example to `export` and send its response unchanged to `replay`. The service regenerates the plan and run, applies the edits in order and verifies the file’s checks, classification, fingerprint and ordered IDs. In this example, seed 8 takes seed 1’s place in the file. Use the file’s verified order for membership and the regenerated run for Playback. Keep fixed-payout files on `/api/v1/replay`.

To check a signed-in session, send the [example bodies](../../../docs/emotiona/symbol-model/v2/examples.json) for `fair-line-forecast`, `fair-line-plan` and `complete-with-later-discards` to their listed routes. Expect a 25% candidate hit rate, then a four-seed plan and a run that fills at draw 30 and records all 36 draws. A shortage also returns HTTP 200, with `lastFillAt` set to null.

For [weight search](../../../docs/emotiona/symbol-model/v2/math.md#weight-search-revision-1), compare the source against finalists with a non-null ordinary forecast. In `sampled-search-recheck`, trial 1 estimates 317 draws and its ordinary forecast estimates 259. Use 259 for the comparison. Send the selected spec to `plan` and `runs` to measure actual fill. Keep the first `fitBasis` and its explicit counts intact when searching again.

For [comparison](../../../docs/emotiona/symbol-model/v2/README.md#search-and-comparison), use two runs from the same game. The service checks the game IDs before evaluating either run. A null quota means the return was absent from that plan. In a sampled forecast the return may still occur, as in `sampled-run-with-unseen-key`. Changes are active minus baseline. In `compare-edited-order`, a swap leaves the metrics unchanged and reduces the overlap to three of the four active seeds (75%). Matching IDs can yield different payouts.

## Run limit

All v2 symbol routes share the `EMOTIONA_MAX_RUNS` limit with run generation, odds search, swap validation, comparison, export and replay. When every slot is busy, the service answers 503 with `Retry-After: 1` and the `service_busy` error. The client can wait and resend the same request. Only v1 plans bypass this limit.

Each calculation keeps its slot until it finishes, even if the client has gone.

## Shutdown

SIGTERM or Ctrl-C starts a drain. The service logs `draining`, stops accepting connections and lets in-flight requests finish. It then waits for every run to return its slot.

- A clean drain logs `drained` and exits with status 0.
- If the drain takes longer than `EMOTIONA_DRAIN_SECONDS`, the service logs `drain timed out` and exits with status 1. The limit counts from the signal.

Set the stop timeout of the process manager above `EMOTIONA_DRAIN_SECONDS`. Otherwise the manager kills the service before it can finish.
