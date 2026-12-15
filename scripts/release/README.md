# Release archive

CI builds one Linux x64 archive, `emotiona-release.tar.gz`, from source. It
holds the `emotiona-api` binary and the built Studio.

## Layout

Entries have no `./` prefix and no links:

```
bin/
bin/emotiona-api
release.txt
web/
web/index.html
web/...
```

- `release.txt` is the 40-character lowercase commit SHA plus one newline.
- Every entry is owned by uid 0 and gid 0 (numeric).
- Directories and `bin/emotiona-api` are mode 0750; all other files are 0640.
  Nothing is readable by others, so activation must give the service user's
  group read access to the extracted tree.

## CI

The `release` job runs after `check` on code pull requests and on pushes to
`main`. It is skipped for docs-only pull requests. It tests these scripts,
builds the service and Studio, packages the archive, and smoke-tests the
extracted copy.

Only pushes to `main` upload the archive, as the artifact
`emotiona-release-<run attempt>`, kept for 7 days. The job outputs
`artifact-name` and `artifact-id`; both are empty on pull requests.

## Scripts

Run these on Linux with bash, curl, tar and python3.

```
bash scripts/release/package.sh <binary> <web-dir> <sha> <output.tar.gz>
mkdir extracted && tar -xzf <output.tar.gz> -C extracted
bash scripts/release/smoke.sh extracted <sha>
bash scripts/release/test-smoke.sh
```

`smoke.sh` starts the extracted binary with production-like settings and
creates a root account (`smoke-root`) in a temporary `EMOTIONA_DATA_DIR`, then
checks the layout (including `web/sign-in.html` and `web/.vite/manifest.json`),
`/api/health`, that a signed-out `/` is `web/sign-in.html` with
`Cache-Control: no-store`, that a plan request without a session gets 401,
sign-in, that the signed-in `/` is `web/index.html` with
`Cache-Control: no-cache`, the plan request with the session, and SIGTERM
shutdown.
`test-smoke.sh` tests both scripts against a python stub and needs no Rust
build.

`smoke_plan_request` in `smoke.sh` signs in through `POST /api/auth/login`
(with a same-origin `Origin` header) and sends the session cookie it gets back
with the plan request. It reads `docs/solar-ridge/service/examples.json`, or the file named
by `EMOTIONA_SMOKE_EXAMPLES`.
