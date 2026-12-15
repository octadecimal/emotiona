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

From the repository root, choose an unused port for this worktree.

```sh
corepack pnpm exec nx run studio:dev --host 127.0.0.1 --port 5173
```

Open the local URL printed by Vite. Create a personal game or explore the
Solar Ridge example. Studio keeps one game in memory and clears it on reload.
These entry flows use synthetic data and run without a backend.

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
