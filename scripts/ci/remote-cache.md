# Emotiona CI cache

`corepack pnpm check` uses the local Nx cache by default. CI selects `workspace_trusted` only for a protected main push to `octadecimal/slotbench` with all four repository variables configured:

| Variable | Value |
| --- | --- |
| `EMOTIONA_CACHE_ENABLED` | `true` |
| `EMOTIONA_CACHE_URL` | Private HTTPS endpoint using the cache host's certificate name |
| `EMOTIONA_CACHE_TAILNET_CLIENT_ID` | Dedicated cache-only Tailscale federated identity |
| `EMOTIONA_CACHE_TAILNET_AUDIENCE` | Audience issued for that federated identity |

Only the trusted workspace job requests `id-token: write`. Each of its parts joins the tailnet for itself. If joining the tailnet fails, workspace checks run with an empty cache URL. The regular workspace job runs the same checks, including the disposable cache tests, on code PRs without GitHub OIDC or tailnet credentials. Nx release builds continue to use `--skip-nx-cache`.

Infrastructure and activation require separate approval. Before enabling the flag, verify disk headroom, the filesystem quota, and TLS. Configure the [Tailscale federated identity](https://tailscale.com/docs/features/workload-identity-federation?tab=github+actions) with Auth Keys write scoped to `tag:emotiona-cache-ci`. Require the repository and its numeric ID, the `.github/workflows/ci.yml` workflow ref on main, and the protected main push claims. Grant that runner tag access only to the cache listener on its dedicated port. Use the cache identity's Tailscale audience for joining and the separate `emotiona-nx-cache` audience for cache requests.

The client asks GitHub for a token with audience `emotiona-nx-cache`. The service checks the token signature and lifetime against GitHub's issuer and public keys. Its policy requires `octadecimal/slotbench`, the configured repository ID, `.github/workflows/ci.yml`, and a push to protected `refs/heads/main`. Pull requests and forks have no production read or write access.

The client starts a per-run adapter on loopback and uses the Nx self-hosted HTTP protocol. Each transfer has a three-second deadline, including the OIDC request. The adapter translates upstream failures into misses or skipped uploads. Nx executes once and supplies the exit status. The archive validator accepts successful Nx 24.1.1 results containing only terminal output and an exit code, which covers the current Cargo format, lint, and type checks. Run the focused integration tests before changing the Nx version or cacheable outputs. [Nx self-hosted cache protocol](https://nx.dev/docs/kb/self-hosted-caching)

The service entry point is `node scripts/ci/remote-cache-service.mjs` with the root production dependencies installed. Set `EMOTIONA_CACHE_REPOSITORY_ID` to the numeric GitHub repository ID and `EMOTIONA_CACHE_DIRECTORY` to a private absolute cache-only directory. The service listens on loopback at `EMOTIONA_CACHE_PORT` (default `8081`) for a local TLS terminator. Provision a filesystem quota separately to cover filesystem allocation and metadata. The service reserves at most 1 GiB of entry bytes, including in-progress uploads, and serves each entry for up to seven days from its original upload. Only one instance may own the directory. After an unclean stop, confirm the previous process has exited before removing the stale `.lock`. The next start clears any incomplete writes.

Run the disposable service and separate-workspace Nx checks after installing dependencies.

```sh
node --test scripts/ci/remote-cache.test.mjs
```

After approval, validate the live claims, restricted tailnet access, and TLS against a disposable endpoint. Confirm that a second protected main run restores an eligible Cargo check from the first, that rejected identity and endpoint access fall back to local checks, and that a same-repository PR cannot join or access the cache. Confirm that the required check still validates the browser inventory and hands release the correct history artifact.
