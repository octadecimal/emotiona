# Emotiona navigation and game settings

**Status:** active

Slices 1 to 3 have merged for Studio 0.x. Slice 4 is proposed for Studio 1.x and is not yet authorized.

[Planning index](../plans.md) · [Studio](solar-ridge.md) · [Saved games](saved-games.md) · [Help](studio-help.md)

**Goal** Keep the game, run and current view in sight while reading a long result. Give the charts the space now occupied by routine save information and a shortcut to an unrelated example.

## Why

The [original overview](../solar-ridge/reference/overview.png) and [playback study](../solar-ridge/reference/playback.png) put the run picker and underlined destinations in the header. The [style guide](../solar-ridge/style-guide.md#overview) separates navigation from the scrolling landscape. The archived V3 camera study (`camera/experience.js` and `camera/camera.css`) holds the header apart during horizontal pans. Its sticky rule targets the motion controls. Neither the screenshot nor that transition proves the navigation stayed pinned during **vertical** scrolling.

[The first shell](https://github.com/octadecimal/emotiona/pull/12) shipped an ordinary header. [Live Overview](https://github.com/octadecimal/emotiona/pull/33) introduced a wrapping [Run views row](../../apps/studio/src/workspace-run-nav.css) below the landscape. No removal of a sticky workspace header or rationale for dropping one turned up in those changes or the subsequent header and navigation history. Tying navigation to available results explains its conditional rendering. Whether that motivated its placement is an inference. The result today is that the game and the route back to another view both scroll away.

[Logo navigation](https://github.com/octadecimal/emotiona/pull/93) duplicated the ordinary Welcome action. [Saved games](https://github.com/octadecimal/emotiona/pull/95) added the owner save notice and a separate **Explore Solar Ridge** button to the active saved workspace, including reader mode. In [Studio](../../apps/studio/src/studio.tsx) it opens a temporary example, keeping the saved workspace mounted but inactive underneath. It does not start the Midnight Valley tour, publish anything or turn the open game into a sample. The [saved-games journey](../../apps/studio/e2e/saved-games.spec.ts) demonstrates the reason to keep a way in from a game. You can edit the example and return to your previous work without adding it to your history. Its prominent placement makes that optional detour look like part of the game.

For Studio 1.x, [PR #223](https://github.com/octadecimal/emotiona/pull/223) delivered the first sticky, condensing header and stage row outside any slice in [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx), [shell.css](../../apps/studio/src/studio-preview/shell.css) and [sticky-chrome.ts](../../apps/studio/src/studio-preview/sticky-chrome.ts). Measured heights shrink from 106 px at rest to 73 px condensed on a 1280 px desktop, and from 208 px to 73 px on a 390 px phone. That still leaves too much vertical chrome on screen during scrolling, especially on phones where utility panel buttons, help, exit and stage navigation compete for width at the top of the viewport.

## Decisions

1. Put save status and public/private controls in Game Settings and remove their full-width bar (Dec 15, 2026).
2. Keep the header and navigation together, sticky and compact on scroll in the style of Folkstead (Dec 15, 2026).
3. Put an icon-only Guided tour beside Help and drop the duplicate Welcome text now that the logo goes home (Dec 15, 2026).
4. Queue this work at relatively high priority with parallelism and merge the slices on green (Dec 15, 2026).
5. Use R1 with the compact header and the gear beside the game name (approved Dec 15, 2026).
6. Shrink the Studio 1.x header further on desktop: keep two rows with left-aligned stage tabs at rest, and condense on scroll into one ~44 px row with the six stage tabs inline directly after the game name and icon-only Help and "Return to existing Studio" buttons (Dec 16, 2026).
7. On phones in Studio 1.x, use a single-row top bar (logo mark, game name only, and 44 px icon buttons for Panels, Help (`?`) and Return (exit), each with its full accessible name and tooltip), move the six stages to an iOS-style bottom toolbar (icon over a short label, 52 px plus the safe-area inset, with an active pill as in Folkstead and Virtue Crew's up-to-six-item pattern), and open the five utility panels (Inspector, Preview, Math, Issues, Jobs) from the Panels button inside a modal bottom sheet with Back and Close (Dec 16, 2026).
8. Hide the phone stage toolbar while scrolling down and return it when scrolling up, at the page end, or on focus (Dec 16, 2026).
9. Use mockup Revision 2 as the approved visual specification for Slice 4 (approved Dec 16, 2026).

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

### Slice 4: Compact Studio 1.x header and phone stage toolbar

- **Status:** in progress
- **Merge:** after testing

Picked for a build by the user on Dec 16, 2026.

Mockup: [Compact Studio 1.x header and phone stage toolbar](mockups/studio-navigation/4.html)

**Outcome** Studio 1.x condenses on desktop into a single ~44 px header row while scrolling, and on phones uses a single-row top bar, a retracting iOS-style bottom stage toolbar and a modal Panels bottom sheet matching mockup Revision 2.

**Changes for members** On wide desktops, scrolling shrinks the Studio 1.x header and stage tabs into one compact row with icon-only Help and Return controls. On phones, the top bar shows only the logo mark, game name and icon buttons for Panels, Help and Return; the six stages move to a bottom toolbar that hides while scrolling down and returns on scroll-up, page end or focus; and utility panels open inside a modal bottom sheet instead of stacking below the workspace.

Builds on [PR #223](https://github.com/octadecimal/emotiona/pull/223), which shipped the first Studio 1.x sticky condensing header outside any slice. Decision 4 and the parallel integration rules above applied only to Studio 0.x Slices 1 to 3; Slice 4 has no `Merge` policy yet and waits for testing unless the owner sets one when authorizing it. Desktop and phone stay in one slice because both share [shell.tsx](../../apps/studio/src/studio-preview/shell.tsx), [shell.css](../../apps/studio/src/studio-preview/shell.css), [sticky-chrome.ts](../../apps/studio/src/studio-preview/sticky-chrome.ts), [workflow-help.tsx](../../apps/studio/src/studio-preview/workflow-help.tsx), [host.tsx](../../apps/studio/src/studio-preview/host.tsx), [registry.ts](../../apps/studio/src/studio-preview/registry.ts), [index.html](../../apps/studio/index.html) and mockup Revision 2 (Decisions 2, 6, 7, 8 and 9).

Proposed scope and rules:

- **Breakpoints and responsive transitions:** Condense to a single header row at `>= 1100 px`, shrinking and truncating `.studio-preview-game` (`min-width: 0`) so all six stage tabs, up to five utility panel buttons and icon-only Help and Return fit with no horizontal overflow even with a 40-character game name. Between `641 px` and `1099 px`, keep today's two compact rows with text Help and Return buttons. Use the `<= 640 px` width breakpoint for phone layout (tablets and wide landscape phones such as 844 × 390 use the desktop layout; the bottom toolbar and modal Panels sheet are `<= 640 px` only). Observe the `<= 640 px` media query reactively rather than only on mount: crossing from desktop to phone closes an open inline panel instead of springing a focus-trapping modal; crossing from phone to desktop releases modal inertness and opens the active panel inline (or closes the list-only sheet); crossing while a stage button has focus moves focus to the matching visible stage button.
- **Focus-preserving desktop stage tabs:** Render one set of desktop stage buttons and rearrange them with CSS between the left-aligned rest row and the inline condensed row directly after the game name, so keyboard focus survives condensing and expanding.
- **No empty band under the chrome:** Derive thresholds from the height the chrome loses (`lose = expanded - condensed`): expand when scrolling back up to `Math.max(4, lose)` and condense only past `Math.max(24, lose + 12)` so there is 12 px of hysteresis and no empty band beneath the header in either scroll direction (a deliberate 12 px threshold refinement over mockup Revision 2's script, which left up to a 12 px gap when scrolling back up from `lose` to `lose - 12`). Re-measure expanded and condensed heights safely on mount when loaded already scrolled (back/forward restore or deep link) and on viewport resize or rotation across breakpoints while condensed, so the slot height and thresholds never go stale.
- **Sticky height contract:** Keep the existing sticky slot (`.studio-preview-chrome-slot`), the `--studio-preview-sticky-height` CSS variable and the `scroll-padding-top` clearance logic.
- **Icon-only controls and focus restoration:** Give icon-only Help, Return and Panels triggers their full accessible names and hover/focus tooltips (44 px touch targets on phones). Ensure cancelling the exit confirmation dialog or closing Help restores focus to the active visible trigger across rest, condensed and phone states.
- **Phone toolbar clearance, safe area and keyboard avoidance:** Add `viewport-fit=cover` to the viewport meta tag in [index.html](../../apps/studio/index.html) so iOS exposes a non-zero `env(safe-area-inset-bottom)`. Reserve the 52 px toolbar height plus `env(safe-area-inset-bottom)` in bottom padding and `scroll-padding-bottom` so the last input and status footer are never covered. In Decision 8, "on focus" means keyboard focus entering the bottom toolbar (`focusin` on the toolbar, matching mockup Revision 2), not focusing a page input. Hide the toolbar while the on-screen keyboard is open—detected via a testable `visualViewport` height drop (with editable-control focus fallback)—and reveal the toolbar if keyboard focus tabs into the toolbar itself.
- **Modal Panels sheet:** Build the phone Panels sheet as a modal dialog with a focus trap, inert background, Escape to close and focus restored to the Panels button, preferring the existing Radix Dialog pattern used in [workflow-help.tsx](../../apps/studio/src/studio-preview/workflow-help.tsx). List the registered panels (up to Inspector, Preview, Math, Issues and Jobs) respecting capability and pending-edit disabled states; selecting a panel displays it inside the same sheet with Back and Close. Triggering inspection from a stage editor on phones opens the sheet directly to Inspector. Making the background inert is an intentional mobile tradeoff: members close the sheet before returning to stage editor controls or Undo/Redo. While a panel edit is pending (`draft.pending`), preserve the existing pending-edit guard by disabling Back, Close, scrim dismissal and Escape while keeping the panel's Apply/Discard controls reachable inside the sheet so the user is never trapped; once applied or discarded, normal dismissal resumes.
- **Issues badge:** Add an optional panel badge/issue-count hook on `StudioRegistry` (receiving the draft) so `StudioShell` reads issue counts without coupling to opaque panel internals. Show the badge on the phone Panels button and include the count in its accessible name when the Issues panel is registered and the count is greater than 0; omit the badge otherwise (including in production until an Issues panel is registered).
- **Disabled stages and motion:** Use the brighter disabled stage color (`#7d8aa0`) and keep `"Unavailable"` in each disabled stage's accessible name, which [studio-shell.spec.ts](../../apps/studio/e2e/studio-shell.spec.ts) relies on. Respect `prefers-reduced-motion` for all header, brand and toolbar transitions.

**Verify** Add or update unit tests in [shell.test.tsx](../../apps/studio/src/studio-preview/shell.test.tsx) covering: lost-height condense/expand thresholds (no empty band on scroll-up, initial load already scrolled, and viewport resize across breakpoints while condensed); `--studio-preview-sticky-height` and `scroll-padding-top`; phone toolbar hide/return (scroll down, scroll up, page end, toolbar `focusin`, mocked `visualViewport` keyboard open and tabbing into toolbar); reactive `<= 640 px` breakpoint crossing (panel state and stage focus); modal Panels sheet navigation (list, panel view, Back, Close, Escape, focus restoration and pending-edit dismissal lock/unlock); the `StudioRegistry` Issues badge hook (populated vs zero/unregistered); and disabled stage accessible names. Update [studio-shell.spec.ts](../../apps/studio/e2e/studio-shell.spec.ts) and every other Studio 1.x Playwright spec that opens or asserts utility panels (`complementary` Inspector/Preview) in the `narrow-phone` (320 px) project so phone journeys use the modal Panels sheet flow, and add viewport coverage at 1280 px, 1100 px (with a 40-character game name and five panels), 390 px and 320 px for the condensed desktop row, phone top bar, bottom toolbar retraction/clearance and safe-area CSS padding, modal Panels sheet and `"Unavailable"` stage names. Run `corepack pnpm check` and the affected browser specs with `corepack pnpm exec nx run studio:e2e -- <spec>` before pushing as required by [AGENTS.md](../../AGENTS.md#verification) (on a workstation without a local Rust/MSVC linker for the API binary, report that environment blocker explicitly and verify the full browser suite in CI). Include side-by-side screenshots of the built Studio and `mockups/studio-navigation/4.html` at 1280 px, 390 px and 320 px (rest, condensed and phone sheet states) in the slice pull request, noting the deliberate scroll-up threshold refinement, per the approved-mockups rule in [PR #225](https://github.com/octadecimal/emotiona/pull/225), and check home-indicator safe-area clearance on an iOS device or simulator during owner testing.

## Tradeoffs and verification

A permanent full-size header costs space on phones. Two compact phone rows keep controls reachable in Studio 0.x without covering the charts with a sidebar, while in Studio 1.x a single-row phone top bar paired with a retracting bottom stage toolbar and modal Panels sheet maximizes reading space without losing one-tap access to stages or utility tools. A dialog adds a click for sharing or opening a phone panel—and on phones trades simultaneous side-by-side editing while Inspector is open for readable layout—while preserving work and scroll position. Moving the example to Help adds a step while keeping the safe return path. The landscape, primary actions and charts still travel together. No change to payout math, stored formats, default audience, tour narrative or sample lifetime.

For each slice run `corepack pnpm check` and the affected Studio browser journeys (`corepack pnpm exec nx run studio:e2e -- <spec>`). Check the feature preview with isolated accounts on desktop and phone. CI runs the full browser suite. Recheck the combined journeys after integration, especially when symbol persistence or replay changes the available views.
