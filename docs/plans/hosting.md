# Hosting and deployment

**Status:** proposed

This plan was proposed on 2026-12-14, after the Emotiona VPS and its Cloudflare Tunnel were provisioned. No slice is authorized. emotiona.app keeps serving its 503 placeholder until the final slice.

[Planning index](../plans.md) · [Emotiona Studio](solar-ridge.md)

**Goal** Once CI passes, a merge to `main` deploys to the Emotiona VPS without manual steps, and a failed release rolls itself back. Signed-in viewers use Studio at emotiona.app, and the root account manages the other accounts.

## Why

The [Emotiona Studio plan](solar-ridge.md#delivery) leaves hosting, authentication and deployment out of scope. The owner wants merges to `main` to deploy automatically, as Folkstead's do, and wants the demo kept behind a login.

The server is already running:

- It is an OVHcloud VPS-1 in US-EAST-VA with 2 vCPUs and 4 GB of RAM, running Ubuntu 26.04 LTS.
- It accepts no inbound public ports. `cloudflared` carries web traffic for emotiona.app, and SSH is reachable only on the tailnet as host `emotiona`.
- A system user `emotiona` owns `/var/lib/emotiona/data`, and `/opt/emotiona` is ready for releases.
- The tunnel returns 503 for emotiona.app until the app listens on `localhost:8080`.

The pipeline adapts Folkstead's `production` and `deploy` jobs. Folkstead builds a release archive from source and smoke-tests the extracted archive. On a push to the default branch, it skips revisions that a newer push has superseded. It then streams the archive over SSH to a forced-command deploy user, activates it, and checks health and the served `index.html`. Two parts differ for Emotiona:

- **Transport.** Folkstead reaches Google Cloud through IAP. Emotiona uses Tailscale.
- **Release contents.** The archive holds one Rust binary and the static Studio build. It needs no Node runtime.

## Decisions

1. Host the demo on one OVHcloud VPS for no more than $20 a month. Route web traffic through Cloudflare Tunnel and administrative SSH through Tailscale, with no inbound public ports. Confirmed 2026-12-14.
2. Serve the bare domain emotiona.app. Confirmed 2026-12-14.
3. Gate the whole site behind Emotiona's own login, with no third-party authentication. Store accounts and hashed passwords in SQLite. The root account `dylanh` creates the other accounts from an admin section. Confirmed 2026-12-14.
4. Once CI passes on `main`, a merge deploys automatically, as in Folkstead. Confirmed 2026-12-14.

## Slices

### Slice 1: Serve Studio and health from the service

- **Status:** in progress
- **Depends on:** solar-ridge/2
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** The Solar Ridge service binary serves the built Studio, a health endpoint and the API on one origin, configured from the environment. The service needs no other process in production.

The slice covers:

- **Binding.** Bind to `EMOTIONA_ADDR`, which defaults to `127.0.0.1:8080`. Refuse to start on an invalid value.
- **Static files.** Serve `EMOTIONA_STATIC_DIR` with a fallback to `index.html` for client routes. Unknown `/api/` paths keep returning JSON errors. Hashed `/assets/` files are cached as immutable, and `index.html` is revalidated.
- **Health.** `GET /api/health` returns `{"status":"ok","release":"<EMOTIONA_RELEASE>"}` without authentication. It does no simulation work.
- **Shutdown.** On SIGTERM, stop accepting connections and give runs in flight a bounded drain period.
- **Run limits.** Run simulations off the async workers. If Slice 2 of the Studio plan leaves concurrency unbounded, cap concurrent runs so that the two-core server stays responsive. Reply 503 with `Retry-After` when the cap is reached.

**Verify** Router tests run against a temporary static directory. They cover a deep link, an asset, an unknown API path, cache headers, the health body and a saturated run limit. Start the release build locally and run the Slice 11 example requests from the Studio plan through the served origin. Time the 500,000-draw run on two cores and compare it with Cloudflare's proxy read timeout. Run `corepack pnpm check`.

### Slice 2: Package and smoke-test a release in CI

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A `release` job in `.github/workflows/ci.yml` builds a Linux x64 archive from source after `check` passes. It checks the extracted archive the way production runs it. On a push to `main`, the job uploads the archive for deployment.

The slice covers:

- **Build.** Build on `ubuntu-24.04` with `cargo build --release --locked` for the service binary and `nx run studio:build`. Never restore build output from a cache.
- **Layout.** The archive holds `bin/<service>` and `web/` (the Studio build). It also holds `release.txt` with the commit SHA. Files have numeric root ownership and no world access.
- **Smoke test.** Extract the archive and start the binary on a free port with production settings. Check that health reports the SHA, `/` matches the archived `index.html`, and one Slice 11 plan request succeeds.
- **When it runs.** The job runs on code pull requests and on pushes to `main`, and skips docs-only changes. It uploads the archive only for pushes to `main`, with 7-day retention.
- **CI layout.** `check` remains the required check. The job reads the existing docs-only result through a job output. Whichever of this slice and ci-performance/3 lands second updates the other's workflow changes.

**Verify** On the pull request, the release job passes, and its log shows the smoke checks. A deliberately broken health response makes the job fail. A docs-only pull request skips the job and still passes `check`. Lint the workflow with `actionlint`.

### Slice 3: Activate releases on the VPS with rollback

- **Status:** in progress
- **Depends on:** Slice 1
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** Under `deploy/vps/`, the repository installs the service on the VPS, activates releases and rolls them back. The installed service runs a release on `localhost:8080` while the tunnel keeps returning 503.

The slice covers:

- **Service unit.** `emotiona.service` runs `/opt/emotiona/current/bin/<service>` as `emotiona`, with its environment in `/etc/emotiona/env`. It sets `NoNewPrivileges`, a strict read-only system, a private `/tmp`, write access only to `/var/lib/emotiona`, a memory ceiling, and restart on failure.
- **Activation.** `activate-release.sh` takes `<sha>-<artifact id>` and an archive on stdin, and holds a lock while it works.
  - It rejects archives with absolute paths, `..` entries or links, and archives whose `release.txt` does not match the SHA.
  - It extracts into `/opt/emotiona/releases/<id>`, swaps the `current` link atomically and restarts the service.
  - It waits up to 30 seconds for `/api/health` to report the SHA. On failure it restores the previous link, restarts, reports the failure and exits nonzero.
  - It keeps the five newest releases.
- **Deploy user.** `emotiona-deploy` logs in by key only, through a forced command. The command accepts only `activate <40 hex>-<digits>` and runs the activation script through a sudo rule that permits nothing else. The deploy key is separate from the owner's administrative key.
- **Installation.** `install.sh` is idempotent and sets up the user, sudo rule, unit, directories and environment file. The one-time host hardening script stays outside Git.
- **Tests.** `test-activate-release.sh` runs in CI with a stub `systemctl` and a stub server. It covers success, rollback after failed health, a SHA mismatch, unsafe archives, pruning and lock contention.

**Verify** The activation tests pass in CI. On the VPS, install the service and activate an archive built by Slice 2 over the tailnet. Then activate one whose health fails and confirm that the previous release returns. Confirm that the deploy user can run no other command and that `https://emotiona.app/` still returns 503.

### Slice 4: Deploy from CI after merges to main

- **Status:** in progress
- **Depends on:** Slice 2, Slice 3
- **Merge:** on green

Picked for a build by the user on 2026-12-14.

**Outcome** A `deploy` job activates each green `main` release on the VPS and verifies it. The job skips until the repository variable `EMOTIONA_DEPLOY_ENABLED` is `true`. This slice leaves that variable unset.

The slice covers:

- **When it runs.** The job runs only on pushes to `main`, after `release` succeeds, and only when the variable is `true`. It uses the `production` environment and a `emotiona-production` concurrency group that queues runs.
- **Superseded revisions.** Before connecting and again before activating, it skips the revision if `main` has moved past it.
- **Connection.** It joins the tailnet as an ephemeral node tagged `tag:ci`, using a Tailscale OAuth client stored in the environment's secrets. The tailnet policy lets `tag:ci` reach only port 22 on the Emotiona server. SSH uses the deploy key and a pinned host key, with strict checking.
- **Activation and checks.** The job streams the archive to the forced command and fails when activation or rollback fails. It then checks health and `index.html` on the server through that forced command. Public checks wait until Slice 8 opens emotiona.app.
- **Secret hygiene.** Secrets never reach pull request runs, logs or the archive. The key file lives in a temporary directory that is deleted on exit.

**Verify** Lint the workflow with `actionlint`. On pull requests and with the variable unset, the job is skipped and `check` and `release` still pass. Exercise the superseded-revision path against a stub ref. Confirm with the owner that the Tailscale OAuth client, tailnet policy, GitHub environment and secrets exist. The first real run waits for Slice 8's deployment authorization.

### Slice 5: Accounts and sign-in

- **Status:** in progress
- **Depends on:** Slice 1, solar-ridge/3
- **Merge:** after testing

Picked for a build by the user on 2026-12-14.

**Outcome** Under decision 3, every Studio page and API route except health, the sign-in page and its assets requires a signed-in account.

The slice covers:

- **Storage.** SQLite lives in `EMOTIONA_DATA_DIR`, with versioned migrations. Store accounts with argon2id password hashes, a role of root or member, and a disabled flag.
- **Sessions.** Keep a sessions table that stores only token hashes, with idle and absolute expiry.
- **Cookie.** The session cookie is `__Host-`, `HttpOnly`, `Secure` and `SameSite=Strict`.
- **Endpoints.** Add `POST /api/auth/login`, `POST /api/auth/logout` and `GET /api/auth/me`. State-changing requests require JSON and a same-origin `Origin` header.
- **Sign-in limits.** Limit sign-in attempts per username and per client address. Trust `CF-Connecting-IP` only on loopback connections from the tunnel. Errors never reveal whether an account exists.
- **Root account.** A `create-root` subcommand reads the root password from stdin and refuses to run once a root exists. On the VPS it runs once, with the password for `dylanh` collected by secure request. Local and test accounts use the password `test`.
- **Studio.** A sign-in screen, sign-out and a redirect after expiry. Studio sessions stay in memory as Studio decisions 6 and 7 require.

**Verify** Service tests cover each route's access, wrong passwords, disabled accounts, expiry, cookie attributes, rejected cross-origin requests and the attempt limit. A browser journey covers sign-in, a deep link redirect, sign-out and expiry at desktop and phone widths. Confirm the database holds no plaintext passwords or tokens. Run `corepack pnpm check` and the Studio browser tests.

### Slice 6: Admin accounts

- **Status:** in progress
- **Depends on:** Slice 5
- **Merge:** after testing

Picked for a build by the user on 2026-12-14.

**Outcome** The root account manages accounts from an admin section, and every account can change its own password.

The slice covers:

- **Admin actions.** Root can list accounts, create a member with an initial password, disable or enable an account, reset a password and revoke an account's sessions.
- **Access.** The admin routes return 403 for members and hide their navigation entry.
- **Safety rules.** The root account cannot be disabled or demoted, and the service enforces this. Changing a password revokes the account's other sessions.

**Verify** Service tests cover each admin action for root and for members, the root protections, duplicate usernames and session revocation. A browser journey has root create a member, who then signs in, changes their password and is refused access to the admin section.

### Slice 7: Back up the accounts database

- **Status:** proposed
- **Depends on:** Slice 5
- **Gates:** Choose the backup destination and retention within decision 1's budget. Cloudflare R2 through Litestream is the leading option.

**Outcome** The SQLite database is backed up continuously or on a schedule to storage off the VPS. A documented restore rebuilds it on a fresh server.

**Verify** Restore into a scratch directory and compare the accounts with the source. Confirm the backup credentials can only reach their own bucket and stay out of Git and logs.

### Slice 8: Open emotiona.app

- **Status:** proposed
- **Depends on:** Slice 4, Slice 6, solar-ridge/3
- **Gates:** Verify the full stack is ready, and get the owner's separate authorization to deploy and switch public traffic.

**Outcome** CI deploys `main` to the VPS, and emotiona.app serves the signed-in Studio.

The slice covers:

- **Deploy.** Set `EMOTIONA_DEPLOY_ENABLED` and confirm the first automatic deploy.
- **Root account.** Create the root account by secure request.
- **Tunnel.** Point the tunnel's emotiona.app rule at `http://localhost:8080`. Keep the tunnel configuration in `deploy/vps/` without its credentials.
- **Public checks.** Add public health and `index.html` checks to the deploy job.

**Verify** A merge to `main` deploys and passes the public checks. A visitor who is signed out sees only the sign-in page, and unauthenticated API requests return 401. Sign in as `dylanh` and create a member account. Run a Solar Ridge plan and the largest allowed run through the tunnel, checking against the timeout measured in Slice 1. Simulate a failing release and confirm that it rolls back while the site stays up.

## Considered and set aside

- **Cloud Run, Firebase Hosting and Cloudflare Workers.** Request timeouts, cookie limits or the lack of a safe home for SQLite rule them out, as the hosting research found. A small VPS also fits decision 1's budget.
- **Tailscale SSH for deploys.** Its check mode requires browser reauthentication, which blocks unattended deploys. The server uses OpenSSH, reachable only on the tailnet.
- **Pulling releases on the server.** Having the server poll GitHub for releases would need a GitHub token on the server and would leave CI blind to failures. Pushing from CI reports the outcome on the merge's run, as Folkstead's deploys do.

## Risks

- **Two cores, long runs.** A heavy run can starve requests or exceed Cloudflare's proxy timeout. Slice 1 caps concurrent runs and measures the largest run. Slice 8 retests through the tunnel.
- **Two slices edit the CI workflow.** Slices 2 and 4 here and ci-performance/3 all change `.github/workflows/ci.yml`. Each keeps the required `check` name, and the later pull request adapts to the earlier one.
- **The CI path into the tailnet.** A leaked CI credential could reach the server. The tag policy limits it to SSH on one host, and the forced command limits that to activating a release whose SHA matches. Both credentials live only in the `production` environment.
