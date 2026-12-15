# Emotiona navigation and game settings

**Status:** complete

All three slices have merged, including the compact header, docked run controls and Game Settings.

[Planning index](../plans.md) · [Studio](solar-ridge.md) · [Saved games](saved-games.md) · [Help](studio-help.md)

**Goal** Keep the game, run and current view in sight while reading a long result. Give the charts the space now occupied by routine save information and a shortcut to an unrelated example.

## Why

The [original overview](../solar-ridge/reference/overview.png) and [playback study](../solar-ridge/reference/playback.png) put the run picker and underlined destinations in the header. The [style guide](../solar-ridge/style-guide.md#overview) separates navigation from the scrolling landscape. The archived V3 camera study (`camera/experience.js` and `camera/camera.css`) holds the header apart during horizontal pans. Its sticky rule targets the motion controls. Neither the screenshot nor that transition proves the navigation stayed pinned during **vertical** scrolling.

[The first shell](https://github.com/octadecimal/emotiona/pull/12) shipped an ordinary header. [Live Overview](https://github.com/octadecimal/emotiona/pull/33) introduced a wrapping [Run views row](../../apps/studio/src/workspace-run-nav.css) below the landscape. No removal of a sticky workspace header or rationale for dropping one turned up in those changes or the subsequent header and navigation history. Tying navigation to available results explains its conditional rendering. Whether that motivated its placement is an inference. The result today is that the game and the route back to another view both scroll away.

[Logo navigation](https://github.com/octadecimal/emotiona/pull/93) duplicated the ordinary Welcome action. [Saved games](https://github.com/octadecimal/emotiona/pull/95) added the owner save notice and a separate **Explore Solar Ridge** button to the active saved workspace, including reader mode. In [Studio](../../apps/studio/src/studio.tsx) it opens a temporary example, keeping the saved workspace mounted but inactive underneath. It does not start the Midnight Valley tour, publish anything or turn the open game into a sample. The [saved-games journey](../../apps/studio/e2e/saved-games.spec.ts) demonstrates the reason to keep a way in from a game. You can edit the example and return to your previous work without adding it to your history. Its prominent placement makes that optional detour look like part of the game.

## Decisions

1. Put save status and public/private controls in Game Settings and remove their full-width bar (Dec 15, 2026).
2. Keep the header and navigation together, sticky and compact on scroll in the style of Folkstead (Dec 15, 2026).
3. Put an icon-only Guided tour beside Help and drop the duplicate Welcome text now that the logo goes home (Dec 15, 2026).
4. Queue this work at relatively high priority with parallelism and merge the slices on green (Dec 15, 2026).
5. Use R1 with the compact header and the gear beside the game name (approved Dec 15, 2026).

- Only the active workspace may portal its run controls into the nearest shell. Use the shell’s measured visible height for scroll clearance, including any docked row and safe-area inset, exactly once. [#120](https://github.com/octadecimal/emotiona/pull/120)
- Keep saving independent of Game Settings. Only the active saved owner can change sharing or recover writes, and each confirmation applies to the game and revisions shown. [#119](https://github.com/octadecimal/emotiona/pull/119)

## Slices

Start all three together at high priority (decision 4). Slice 1 owns the shell in [Studio](../../apps/studio/src/studio.tsx), [WorkspaceActions](../../apps/studio/src/views.tsx) and [styles](../../apps/studio/src/styles.css). Slice 2 owns [Workspace](../../apps/studio/src/workspace.tsx), run navigation and tour placement. Slice 3 owns the saved-game control, Help shortcut and recovery. No new route, application store, service or dependency on unfinished symbol work.

**Shared contract** The shell offers a stable DOM host for run navigation and an optional React node for the game identity, with the current name as fallback. Only the visible workspace portals its own controls into its nearest shell’s host. Pass a scoped ref or context, never a global selector. The shell publishes the measured sticky obstruction as a CSS variable and a readable pixel value. Slice 1 tests with fixtures. Slice 2 can ship its host lookup and sticky in-flow fallback above the landscape when no host exists, measuring any sticky header actually present. Slice 3 can pass its identity node through the current header. Whichever lands first supplies the minimal shared wiring it needs.

**Integration** The build coordinator orders integration while all three develop in parallel. For each overlapping pair (1 and 2, 1 and 3), the later PR reconciles both sides and removes that pair’s temporary wiring before its final checks. The final PR must include the other two landed changes in its tested base. Run the combined journeys and check its current head before merging. This is a behavior dependency for integration, not a start prerequisite. Preserve landed symbol and replay capabilities. The later of slice 3 and [saved-games/5](saved-games.md#slice-5-save-symbol-drafts-and-mixed-histories) integrates both presentations and tests mixed histories. Keep warnings for unsupported session-only work and remove them only for models supported by both client and service. Leave existing plan sections and the [tour rewrite](guided-tour.md) alone.

### Slice 1: Keep game and global actions in a compact sticky header

- **Status:** merged in #120
- **Merge:** on green

The workspace header keeps the game name, home logo, Help, tour star and account menu in reach while the landscape scrolls. On narrow screens the menu also holds New game and the version. The shell reserves space as it shrinks and provides slots for run navigation and game identity.

Rules:

- Only the active workspace may portal its run controls into the nearest shell. Use the shell’s measured visible height for scroll clearance, including any docked row and safe-area inset, exactly once.
- Read `runNavHost` and `stickyHeight` from `useStudioNavigation()` in the controls that need them. Use `--studio-sticky-height` for CSS offsets. Keep charts and playback independent of scroll updates.
- Pass the active owner’s settings trigger as `gameIdentity` to `WorkspaceHeader`. Keep the game name as the fallback and Return to game for an example over a saved game.
- Keep the logo on the guarded exit path. Restore focus to the menu trigger after cancelling an action launched there.

### Slice 2: Dock the active run and views above the landscape

- **Status:** merged in #121
- **Merge:** on green

The active workspace keeps its run picker and current view above the landscape. On phones the picker stays put while the view names scroll. Midnight Valley uses its own controls after Finish and keeps the header in normal flow during the tour.

Rules:

- Only the active workspace may portal controls into its nearest navigation host. Keep the sample host separate from the personal workspace.
- Show the effective destination for the selected run. Keep Start experiment contextual and preserve confirmation for edited runs.
- Reveal focused and selected views within the rail without moving the document. When a view opens, place its heading below the measured sticky stack with an 8 px gap and preserve more specific recovery and drill-down focus.

### Slice 3: Move saving and sharing into Game Settings and the example into Help

- **Status:** merged in #119
- **Merge:** on green

Owners can open Game Settings beside the game name to check saves, recover changes and manage sharing. Warnings remain visible when settings close, and a blocked exit from an account page or example offers a way back. Owners and readers can try Solar Ridge from Help and return to their game.

Rules:

- Keep saving independent of Game Settings. Only the active saved owner can change sharing or recover writes, and each confirmation applies to the game and revisions shown.
- Show the last confirmed audience until the service acknowledges a change. Keep content and sharing failures distinct, reuse the original operation on retry and identify session-only work.
- Keep Solar Ridge temporary. Preserve the saved URL, draft and run, and restore an example under an account page before returning to the saved game.

## Tradeoffs and verification

A permanent full-size header costs space on phones. Two compact phone rows keep controls reachable without covering the charts with a sidebar. A dialog adds a click for sharing but preserves work and scroll position. Moving the example to Help adds a step while keeping the safe return path. The landscape, primary actions and charts still travel together. No change to payout math, stored formats, default audience, tour narrative or sample lifetime.

For each slice run `corepack pnpm check` and the affected Studio browser journeys from `apps/studio` with `node e2e/run.ts` and the relevant spec names. Check the feature preview with isolated accounts on desktop and phone. CI runs the full browser suite. Recheck the combined journeys after integration, especially when symbol persistence or replay changes the available views.
