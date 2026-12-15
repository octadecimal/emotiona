# Emotiona service

One binary serves the built Studio, a health check and the v1 API on one origin. The v1 contract is in [the service README](../../docs/solar-ridge/service/README.md).

## Run it

```sh
cargo run --locked --release -p emotiona-api
```

The service logs one line to stderr when it is ready. It names the address, release, static directory and run limit.

## Environment

Every variable is optional. An invalid value stops the service at start with an `invalid EMOTIONA_...` error.

| Variable | Default | Rules |
| --- | --- | --- |
| `EMOTIONA_ADDR` | `127.0.0.1:8080` | A socket address such as `0.0.0.0:8080` or `[::1]:8081`. |
| `EMOTIONA_STATIC_DIR` | unset | A directory that holds `index.html`. Unset serves the API only. |
| `EMOTIONA_RELEASE` | `dev` | Any non-empty UTF-8 text. It is reported by the health endpoint. |
| `EMOTIONA_MAX_RUNS` | one less than the CPU count, at least 1 | A positive integer. |
| `EMOTIONA_DRAIN_SECONDS` | `10` | A positive integer. |

## Health

`GET /api/health` returns 200 with `Cache-Control: no-store` and this body.

```json
{"status":"ok","release":"dev"}
```

It needs no sign-in, does no simulation work and ignores the run limit. Other methods get a 405 JSON error. The endpoint is not part of the v1 contract.

## Static files

These rules apply only when `EMOTIONA_STATIC_DIR` is set.

- Every `/api` path stays with the API. Unknown API paths still return the JSON 404 error. This holds for `/%61pi`, `//api` and `/./api`, which mean the same path. A path such as `/apiary` is a client route.
- A file under `/assets/` is served with `Cache-Control: public, max-age=31536000, immutable`. A missing asset is a 404 and never falls back to the index page.
- Any other file is served with `Cache-Control: no-cache`.
- Any other path with GET or HEAD gets `index.html` with status 200, so deep links to client routes work.
- Other methods on these paths get a 405.

## Run limit

At most `EMOTIONA_MAX_RUNS` calls to `POST /api/v1/runs` and `POST /api/v1/search` compute at once, sharing one limit. When every slot is busy, the service answers 503 with `Retry-After: 1` and the `service_busy` error. The client can wait and resend the same request. Plans bypass this limit.

A run or search keeps its slot until it finishes, even if the client has gone.

## Shutdown

SIGTERM or Ctrl-C starts a drain. The service logs `draining`, stops accepting connections and lets in-flight requests finish. It then waits for every run to return its slot.

- A clean drain logs `drained` and exits with status 0.
- If the drain takes longer than `EMOTIONA_DRAIN_SECONDS`, the service logs `drain timed out` and exits with status 1. The limit counts from the signal.

Set the stop timeout of the process manager above `EMOTIONA_DRAIN_SECONDS`. Otherwise the manager kills the service before it can finish.
