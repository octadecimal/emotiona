# Emotiona instructions

The [root instructions](../../AGENTS.md) apply here too. For the Rust service in `api`, also follow the [Rust and math instructions](../../libs/emotiona/AGENTS.md).

## Studio

- [Studio](studio) is the web UI, and the [HTTP service](api) serves it.
- Follow the one-way [Studio module layers](studio/module-layers.mjs) when adding folders or cross-folder imports.
- Prefer React 19 with Tailwind CSS, shadcn/ui, Radix, Hookstate, TanStack Router, and React Joyride.
- Design and compose React components to minimize unnecessary re-renders. Keep state close to where it is used and scope subscriptions so updates only re-render the components that depend on them. Use memoization when profiling shows that it helps.

## Verification

- Before pushing Studio flow changes, run the affected browser specs with `corepack pnpm exec nx run emotiona-studio:e2e -- <spec>`. For changes under `deploy/`, run the relevant ShellCheck and shell tests listed in the [CI workflow](../../.github/workflows/ci.yml).
- Exercise the affected user paths in Studio. The [Studio design guide](../../docs/emotiona/studio-design/README.md) describes expected flows. For editing changes, check undo and redo where supported, and save and reopen if the game is persisted.

## Local previews

- Start the Studio preview, and check both the UI and backend.
- Expose the frontend and its `/api` proxy, for example with `tailscale serve --bg http://127.0.0.1:<studio-port>`, or a worktree HTTPS port.
- Keep browser API requests relative to `/api` so Studio works on both local and relayed URLs. Set `EMOTIONA_ADDR` and `EMOTIONA_API_ORIGIN` to use the same worktree API port, as described in the [README](../../README.md#run-studio).

## Deployment and promotion

- Merge approval also authorizes automatic deployment through [CI on `main`](../../deploy/ci/README.md). Docs-only merges skip release and deployment.
- Before merging a PR that changes `deploy/vps/`, follow the [server setup runbook](../../deploy/vps/README.md#updating-the-server-setup) using the PR head.
- Promote to or roll back production only when the owner asks, using the [promote skill](../../.agents/skills/promote/SKILL.md).
