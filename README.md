# Emotiona

The Nx workspace contains the Studio frontend in `apps/studio` and the Rust
library in `crates/emotiona-core`.

## Setup

Install Node.js 24.19.0 (see `.nvmrc`) and [rustup](https://rustup.rs/). On Windows
with the default MSVC Rust toolchain, install Visual Studio Build Tools with the
Desktop development with C++ workload and a Windows SDK. The first Cargo command
selects the toolchain, rustfmt, and Clippy from `rust-toolchain.toml`.

```sh
npm install --global corepack@0.35.0
corepack pnpm install --frozen-lockfile
corepack pnpm check
```

Corepack selects the pinned pnpm version from `package.json`. Commit both
lockfiles when dependencies change.

## Run Studio

Studio needs a signed-in account, and accounts live in a data directory. Create
one once for local use, with the password `test`. In PowerShell:

```powershell
$env:EMOTIONA_DATA_DIR = (New-Item -ItemType Directory -Force target/local-data).FullName
"test" | cargo run --locked --release -p emotiona-api -- create-member me
```

Use `create-root` instead of `create-member` for the first, root account. The
directory holds `accounts.sqlite3`. It sits under `target`, which Git ignores and
`cargo clean` removes. Then use two terminals at the repository root. Start the Rust service in the first, with the same
`EMOTIONA_DATA_DIR`.

```sh
cargo run --locked --release -p emotiona-api
```

Once the service is listening, start Studio in the second.

```sh
corepack pnpm exec nx run studio:dev --host 127.0.0.1 --port 5173
```

The service listens on `127.0.0.1:8080` by default. Vite forwards `/api`
requests to `http://127.0.0.1:8080`. For a separate worktree, choose unused
ports for both processes. For example, in PowerShell set
`$env:EMOTIONA_ADDR = "127.0.0.1:43132"` before starting Cargo and
`$env:EMOTIONA_API_ORIGIN = "http://127.0.0.1:43132"` before starting Vite.
Use the same API port in both settings and a different port for Studio.

Open the local URL printed by Vite and sign in with the account you created.
Chromium and Firefox accept the secure session cookie on `http://127.0.0.1` and
`localhost`. Safari does not, so use an HTTPS URL there. After sign-in, Welcome,
game naming and the Solar Ridge example open without the service. Previewing a plan and generating a run
require the service. Playback uses the returned draw history in memory.
Reloading or closing the page clears the game and its runs.

## Checks

`corepack pnpm check` runs formatting, linting, type checking, unit tests and
builds serially through Nx. To run a single check, use
`corepack pnpm exec nx run rust-workspace:lint` for Clippy or
`corepack pnpm exec nx run studio:test` for Vitest. Use `cargo fmt --all` to
apply Rust formatting.

Run the Studio browser journeys separately at desktop and phone widths.
Install Chromium once and again when Playwright changes versions.

```sh
corepack pnpm --dir apps/studio exec playwright install --only-shell chromium
corepack pnpm exec nx run studio:e2e
```

GitHub Actions runs the same checks on pull requests and pushes to `main`.
Use [Conventional Commits](https://www.conventionalcommits.org/) for commit
messages, for example `feat: add search`.
