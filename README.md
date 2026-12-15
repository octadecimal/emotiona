<p align="center">
  <img src="docs/brand/banner.svg" alt="Mint rosette over the layered Solar Ridge mountains" width="100%">
</p>

<h1 align="center">Emotiona</h1>

<p align="center">A studio for exploring slot math.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#solar-ridge">Solar Ridge</a> ·
  <a href="#brand-assets">Brand assets</a>
</p>

Set payout targets, generate synthetic slot outcomes, and replay draws in seed
order.

## Quick start

### Prerequisites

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

### Run Studio

Use two terminals at the repository root. Start the Rust service in the first.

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

Open the local URL printed by Vite. Welcome, game naming, and the Solar Ridge
example open without the service. Previewing a plan and generating a run require
the service. Playback uses the returned draw history in memory. Reloading or
closing the page clears the game and its runs.

## Solar Ridge

Explore the included [Solar Ridge example](docs/solar-ridge/README.md) in Studio.
Its study compares candidate draws with the retained pool to investigate a
5,442-seed shortfall.

## Checks

`corepack pnpm check` runs formatting, linting, type checking, unit tests, and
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

GitHub Actions runs these checks for workspace changes on pull requests and
pushes to `main`. Documentation-only changes use a lighter CI lane. Use
[Conventional Commits](https://www.conventionalcommits.org/) for commit messages,
for example `feat: add search`.

## Brand assets

- [Responsive README banner](docs/brand/banner.svg)
- App icons: [SVG](docs/brand/app-icon.svg), [32 px PNG](docs/brand/app-icon-32.png),
  [192 px PNG](docs/brand/app-icon-192.png), and [512 px PNG](docs/brand/app-icon-512.png)
- [Studio rosette](apps/studio/src/emotiona.svg) — the existing 10-petal mark
