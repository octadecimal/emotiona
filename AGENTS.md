# Emotiona contributor instructions

## Workflow and repository map

- Start development work with `upshot:upshot-start` and follow the workflow it selects.
- The root `package.json` `scripts.upshot` entry is the sole Upshot pin and must use a full 40-character commit SHA.
- Use the [planning index](docs/plans.md) to find active Upshot plans and build slices. To validate the plans, run `npm run upshot -- plans check` from the repository root.
- The [README](README.md) covers setup, workspace checks, and local Studio startup.
- [Studio](apps/emotiona/studio) is the web UI. The Rust crates cover [game math and execution](libs/emotiona/core), [shared contracts](libs/emotiona/contract), the [HTTP service](apps/emotiona/api), and [export](libs/emotiona/export).

## Implementation

- Follow the one-way [Studio module layers](apps/emotiona/studio/module-layers.mjs) when adding folders or cross-folder imports.
- Use Nx and pnpm through Corepack for the workspace. Use Cargo for Rust. Prefer React 19 with Tailwind CSS, shadcn/ui, Radix, Hookstate, TanStack Router, and React Joyride.
- Write frontend code and tests in TypeScript with `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`. Use type-aware linting and validate external inputs at trust boundaries before using them as application types.
- Design and compose React components to minimize unnecessary re-renders. Keep state close to where it is used and scope subscriptions so updates only re-render the components that depend on them. Use memoization when profiling shows that it helps.
- Identify the constraints the change must satisfy. Choose the simplest design that makes the required behavior easy to predict. Within the scope of the change, keep or add complexity only when you can explain which constraint it serves.
- Clean as you go. When you touch a file and spot a small improvement to readability, correctness, or maintainability, make it if it fits the scope of the task and you can verify it alongside the main change.

## Approved mockups

An approved mockup is the visual specification for the change it covers.

- Match the approved revision's layout, spacing, sizes, colors, typography, icons, copy and interaction states at every width it shows. Copy its CSS values rather than reinterpreting them. Only its sample data and math are illustrative.
- Commit the approved revision with its plan as `docs/plans/mockups/<plan>/<slice-id>.html` and link it from the slice. It stays until the slice's own pull request, which the owner tests, replaces the slice with its summary.
- Before opening the pull request, capture the implementation and the mockup at the same widths and states, and include the pairs in the pull request. Fix every difference, or list each remaining one with its reason. Any visible deviation needs the owner's approval before merge.
- When a mockup conflicts with existing code or another plan, ask the owner instead of choosing silently.

## Verification

- Run `corepack pnpm check` before pushing implementation changes. It runs formatting, linting, type checking, tests, and a build.
- Before pushing Studio flow changes, run the affected browser specs with `corepack pnpm exec nx run emotiona-studio:e2e -- <spec>`. For changes under `deploy/`, run the relevant ShellCheck and shell tests listed in the [CI workflow](.github/workflows/ci.yml).
- Exercise the affected user paths in Studio. The [Studio design guide](docs/emotiona/studio-design/README.md) describes expected flows. For editing changes, check undo and redo where supported, and save and reopen if the game is persisted. For math or contract changes, trace the result through the affected Rust, API, and Studio paths, including replay or export when affected.
- For changes to payout calculations, weights, or replay, check known inputs against independently derived expected results. See the [symbol model](docs/emotiona/symbol-model/README.md) for math and reference fixtures. For changes that produce export packages, reopen the package with the reader and apply the [required checks before download](docs/emotiona/studio-design/math.md#required-checks-before-download).

## Local previews

- For UI or runtime changes, start the Studio preview from the feature worktree with its own ports and isolated demo or test data. Check the UI and backend before PR/CI, keep the preview running through CI, and check responsive changes at phone widths.
- Expose the Studio preview (frontend and `/api` proxy) over Tailscale (for example with `tailscale serve --bg http://127.0.0.1:<studio-port>`, or a worktree HTTPS port) so it is reachable over HTTPS from a phone or remote device.
- For UI review, share the live preview URLs (both the local URL and the Tailscale HTTPS URL as clickable Markdown links) and a short checklist with expected results. Capture screenshots or clips on request.
- Keep browser API requests relative to `/api` so Studio works on both local and relayed URLs. Set `EMOTIONA_ADDR` and `EMOTIONA_API_ORIGIN` to use the same worktree API port, as described in the [README](README.md#run-studio).
- Record the processes you start. Before stopping a process, verify that it belongs to your preview. Use its recorded PID or confirm that the listener on your preview port belongs to your worktree.
- For preview accounts, prefer `test` as both the username and password. When multiple accounts are needed, choose short usernames that describe each account's purpose and are easy to type and remember.
- Keep credentials, operator data, and local previews out of Git.

## Commits and pull requests

- Submit changes through pull requests. Do not push directly to `main`.
- Multiple slices may share a pull request when they need to be verified together and can be reverted together.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit subjects and squash-merge titles. Examples include `feat: add interactive timeline`, `fix: restore playback position`, and `docs: explain local setup`.
- Never attribute commits, pull requests, reviews, or comments to an AI model or provider. Omit `Co-Authored-By` trailers, generated footers, and AI names, signatures, and email addresses, including those added by tooling.
- Merge only after CI passes for the current PR head, the owner tests the change, and the owner explicitly approves the tested revision. Carry approval forward after a conflict-free base-only update only when the diff is unchanged and the base changes do not affect tested behavior. Record both the tested and green SHAs in the merge handoff.
- Merge approval also authorizes automatic deployment through [CI on `main`](deploy/ci/README.md). Docs-only merges skip release and deployment.
- Before merging a PR that changes `deploy/vps/`, follow the [server setup runbook](deploy/vps/README.md#updating-the-server-setup) using the PR head.
