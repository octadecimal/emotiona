# Emotiona

This repository contains an Nx workspace and a starter Rust library in
`crates/emotiona-core`. The planned frontend stack is React, Tailwind CSS,
shadcn/ui, Radix, Hookstate, TanStack Router, and React Joyride.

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

## Checks

`corepack pnpm check` runs Cargo formatting, Clippy, type checking, tests, and
builds serially through Nx. To run a single check, use
`corepack pnpm exec nx run rust-workspace:lint` or substitute another target from
`project.json`. Use `cargo fmt --all` to apply Rust formatting.

GitHub Actions runs the same checks on pull requests and pushes to `main`.
Use [Conventional Commits](https://www.conventionalcommits.org/) for commit
messages, for example `feat: add search`.
