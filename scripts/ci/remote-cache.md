# Emotiona CI cache

`corepack pnpm check` uses the local Nx cache by default. To opt in, the protected main push workspace job needs `id-token: write`, access to the cache endpoint through a dedicated cache-only runner identity, and `EMOTIONA_CACHE_URL` pointing at the private HTTPS endpoint. Keep the URL and permissions scoped to that job. Nx release builds continue to use `--skip-nx-cache`.

The client asks GitHub for a token with audience `emotiona-nx-cache`. The service checks the token signature and lifetime against GitHub's issuer and public keys. Its policy requires `octadecimal/emotiona`, the configured repository ID, `.github/workflows/ci.yml`, and a push to protected `refs/heads/main`. Pull requests and forks have no production read or write access.

The client starts a per-run adapter on loopback and uses the Nx self-hosted HTTP protocol. Each transfer has a three-second deadline, including the OIDC request. The adapter translates upstream failures into misses or skipped uploads. Nx executes once and supplies the exit status. The archive validator accepts successful Nx 24.1.1 results containing only terminal output and an exit code, which covers the current Cargo format, lint, and type checks. Run the focused integration tests before changing the Nx version or cacheable outputs. [Nx self-hosted cache protocol](https://nx.dev/docs/kb/self-hosted-caching)

The service entry point is `node scripts/ci/remote-cache-service.mjs` with the root production dependencies installed. Set `EMOTIONA_CACHE_REPOSITORY_ID` to the numeric GitHub repository ID and `EMOTIONA_CACHE_DIRECTORY` to a private absolute cache-only directory. The service listens on loopback at `EMOTIONA_CACHE_PORT` (default `8081`) for a local TLS terminator. Provision a filesystem quota separately to cover filesystem allocation and metadata. The service reserves at most 1 GiB of entry bytes, including in-progress uploads, and serves each entry for up to seven days from its original upload. Only one instance may own the directory. After an unclean stop, confirm the previous process has exited before removing the stale `.lock`. The next start clears any incomplete writes.

Run the disposable service and separate-workspace Nx checks after installing dependencies.

```sh
node --test scripts/ci/remote-cache.test.mjs
```
