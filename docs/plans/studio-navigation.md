# Emotiona navigation and game settings

**Status:** proposed

Requested Dec 15, 2026. This proposal covers the Studio workspace. The build records the pick separately.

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

## Slices

Start all three together at high priority (decision 4). Slice 1 owns the shell in [Studio](../../apps/studio/src/studio.tsx), [WorkspaceActions](../../apps/studio/src/views.tsx) and [styles](../../apps/studio/src/styles.css). Slice 2 owns [Workspace](../../apps/studio/src/workspace.tsx), run navigation and tour placement. Slice 3 owns the saved-game control, Help shortcut and recovery. No new route, application store, service or dependency on unfinished symbol work.

**Shared contract** The shell offers a stable DOM host for run navigation and an optional React node for the game identity, with the current name as fallback. Only the visible workspace portals its own controls into that host. The shell publishes the measured sticky obstruction as a CSS variable and a readable pixel value. Slice 1 tests with fixtures. Slice 2 can ship its host lookup and sticky in-flow fallback above the landscape when no host exists, measuring any sticky header actually present. Slice 3 can pass its identity node through the current header. Whichever lands first supplies the minimal shared wiring it needs. Reconcile the small overlaps in Studio and WorkspaceActions at integration, remove transitional fallbacks once both sides ship and run the combined checks on the last arrival. Preserve landed symbol and replay capabilities. Leave existing plan sections and the [tour rewrite](guided-tour.md) alone.

### Slice 1: Keep game and global actions in a compact sticky header

- **Status:** proposed
- **Merge:** on green

**Outcome** The app header stays in reach without pinning the landscape or moving the document when it shrinks (decisions 2 and 3).

**Changes for members** Use the logo to return home and the star beside Help to take the tour. Your game stays visible as you scroll.

- On wide screens use one opaque row in the existing Studio container. Order it logo, run navigation, game identity and settings, New game, Guided tour, Help and an account menu. Keep version/changelog, account, root-only Accounts and sign-out reachable with existing role and update guards. Never add creation for readers. Preserve command names and keyboard access. On narrow screens move New game into the menu and use the mark, flexible game name, star, Help and menu. Keep the full name accessible and ellipsize long names. At 320 px allow 10 px margins, four 44 px targets and 124 px for identity including the gear. No overlap, hidden focus or page-wide overflow.
- Reference checked in Folkstead at `df35085f` in `apps/web/src/scroll-state.ts`, `styles.css` and `apps/web-e2e/src/sticky-header.spec.ts`. Adopt its stable reserved slot, collapse past 24 px, expand below 4 px, hold between, and fold away the wordmark. Proposed Studio dimensions differ. Go from 68 to 48 px on desktop and 52 to 44 px on phones, plus a docked 44 px navigation row whenever controls cannot fit, always by 800 px. Switch based on available space, including text zoom. No third row. Use at least 44 px hit areas, a short transition and instant changes with reduced motion.
- Keep controls mounted, preserve focus and never let the empty reserved area intercept clicks. Read initial and restored scroll, update only on threshold crossings, and measure the visible stack on resize, wrapping, mount and transition. Count safe-area insets once. Keep menus and dialogs above navigation. Limit scroll updates to the shell. Do not rerender charts or restart playback.
- Keep the existing **Emotiona Studio home** button and guarded exit handler. Remove only the ordinary **← Welcome** action. Keep **Return to game** for a temporary example over a saved game, including the existing first return via logo. Keep **Return to studio** after the tour. Use a named **Guided tour** icon with a focus/hover tooltip beside **Help**. Retain the labeled Welcome launch. Never expose the underlying workspace's controls on account pages or during the tour.

**Verify** Cover [Studio](../../apps/studio/src/studio.test.tsx), auth, admin, release history and responsive browser journeys. Replace ordinary Welcome button locators with the logo and preserve cancel, focus, discard, export and failed-flush assertions. At 1440, 800, 390 and 320 px scroll 0 → 25 → 10 → 3. Check stable document coordinates, sticky top, no flicker and keyboard focus through resize, menu, Help and tour return. Include root and reader accounts, long names, reduced motion and a short 200% zoom viewport.

### Slice 2: Dock the active run and views above the landscape

- **Status:** proposed
- **Merge:** on green

**Outcome** The selected run and current section stay apparent from the top of Overview to the last row of a long table (decision 2).

**Changes for members** Switch runs and views without scrolling back. On phones swipe across the view names or use the keyboard. The current view stays in sight when it changes.

- Move the existing run selector and **Run views** out of the scrolling content, once each. Use the same run IDs, labels, availability and handlers. On a narrow screen keep the compact run selector fixed at the start of row two. Only the adjacent labels scroll horizontally, with an overflow cue. Reveal the active item on mount, view or run changes and resize, and the focused item on Tab without pulling the document. Never fight a manual swipe. Use a mint underline and weight as well as color, one `aria-current="page"` on the effective view and ordinary keyboard buttons.
- Preserve Overview, Playback, Buckets, Compare and Checks in their existing order when available. Keep Compare conditional and respect model-specific Checks support on the integrated branch. Use the effective fallback after a run switch. The original mockup included Optimize. Today it starts an experiment with eligibility checks and possible confirmation. Keep **Start experiment** contextual. During an experiment show **Optimize** and the existing way back in the sticky area. While editing show **Targets** and the run picker if available, including before the first run as a label alone. Indicate restoring or unavailable results truthfully. No fabricated tabs, silent generation, draft loss or bypassed confirmation.
- Keep the landscape, Edit targets, metrics and charts in normal flow. On explicit view changes focus the destination heading without a browser jump, then reveal it below the visible header with a small gap. Respect more specific focus destinations for errors, recovery, drill-downs and replay. Keep a usable fallback if a focused action disappears. Reserve the measured obstruction plus 8 px once for document scrolling. Recheck after settling. Offset viewport-sticky Targets summaries as well. Preserve local table, editor and dialog scroll containers.
- Use the active sample's own shell, never the hidden personal workspace. While guiding, keep unobtrusive orientation without interactive background actions. Use the actual visible obstruction, or zero if hidden. Replace the independent 26/70 px assumptions in [Guide](../../apps/studio/src/tour/Guide.tsx) and [Sample](../../apps/studio/src/tour/Sample.tsx) with the same measurement for Joyride and reduced-motion positioning. Account for spotlight padding and card space separately. Wait for the destination and sticky layout to settle. Keep the sample's post-Finish return and reminder clear of navigation.

**Verify** Exercise the existing live, bucket, optimization, comparison, replay and [tour](../../apps/studio/e2e/tour.spec.ts) journeys. At 320 × 568, 390 × 844 and desktop reach both ends of the row, switch to an ineligible run, generate from Targets, open an edited-run experiment and return. Confirm one active destination and no duplicate controls from hidden workspaces. Verify keyboard focus, heading and target bounds below the dock in both motion modes. Check the first banner, slider, seed replay, chart and final Checks spotlight, including a resize. Keep card controls reachable for tall targets. Skip, Escape and return after Finish restore the prior scroll, focus, paused run and edits.

### Slice 3: Move saving and sharing into Game Settings and the example into Help

- **Status:** proposed
- **Merge:** on green

**Outcome** Owners can check what has saved, recover interrupted work and control who can open this game without leaving the current view (decision 1).

**Changes for members** Choose **Game settings** beside the game name. The normal workspace has no save row. An unresolved problem stays visible there even with settings closed.

- Use a gear with a visible **Game settings** label on wide screens. On phones keep the gear and game name together, with the same accessible name, focus and hover hint. Show the full name in a titled right-side dialog, a bottom sheet on phones. Use one focus trap with scrollable content, a visible close action and Escape. Confirm in a second step with Cancel focused. Back or Escape there returns to settings. Closing restores trigger focus, scroll, run, draft and selection. Opening or closing never changes visibility or cancels a save.
- Move [SaveStatus](../../apps/studio/src/games/game-views.tsx) presentation, keeping [the controller](../../apps/studio/src/games/save-controller.ts) alive independently of the dialog. Bind to the active owner and epoch only. No owner actions on a reader, example, tour, standalone replay, locked session or hidden workspace. Preserve reader attribution and Copy run. Clear old confirmations on a context or audience change. Never apply a stale confirmation to a new game, revision or opposite action.
- Keep **Saved** and the last confirmed audience inside. Say who can view and copy completed and future saved runs, including diagnostics and swaps, that drafts stay private, and that existing copies survive making a game private. Public means signed-in members. Keep the first completed run requirement and creation defaults. Require an explicit **Make private** or **Make public** confirmation. Keep the confirmed value until acknowledgement, suppress duplicate submissions and announce the result.
- Keep **Saving…** and any pending audience request distinct. Provide a small progress mark on the trigger and one polite status announcement, without shifting the header. Publishing waits for earlier changes and needs current editable content. Preserve making private when content is conflicted. Respect recovery and pending-visibility locks. If a receipt is lost, show the last confirmed audience and **Change to private unconfirmed** (or public), never imply a successful change.
- For failures, show an enduring warning icon and **Not saved** or **Check sharing** on the trigger, with a single alert and accessible details. Keep the warning when dismissed, including after an exit that failed to flush. Open directly to the problem. Preserve retry timing and operation identity, queue-full guidance, explicit audience review for a pending run, and re-confirmation for changed sharing. Present concurrent content and visibility issues separately. Offer **Save as private copy** and **Reload latest** for conflicts, with existing discard and session-only warnings. Never label unsaved symbol work as saved. Keep tab-only work clearly identified in its own view until persistence is actually supported.
- Move **Explore Solar Ridge · Example** from the workspace body into [Help](../../apps/studio/src/help/studio-help.tsx) for the same saved owners and readers. Say “Try changes in a temporary example, then return to your game.” Close Help before opening the example and prevent its focus restoration from stealing the new heading. Keep the original button on first and returning Welcome, distinct from the guided tour and replay. Preserve Example badges, saved URL and return behavior. No nested sample launch or writes to personal history.
- Preserve existing blur, exit, sign-out, reauthentication, reload protection and required-update guards. Never hide urgent recovery behind an inaccessible trigger. If the workspace becomes inactive, keep its state isolated and surface outstanding issues on return.

**Verify** First exercise the [saved-games browser cases](../../apps/studio/e2e/saved-games.spec.ts) and controller tests with delayed, failed and stale responses. Close during a save, reopen, retry a dropped response and verify one write effect. Fail both channels, change audience in a second tab during confirmation, resolve a content conflict each way, make private despite a conflict, and check reader revocation and prior copies. Verify mixed model warnings, keyboard confirmation and cancellation, focus return, long names and an unobscured warning at 320 px. Assert no routine bar or owner action in temporary and read-only contexts. Enter Solar Ridge from both Welcome states and from Help over a saved owner and reader. Edit it, return and reload. Verify original URL, previous draft, run and no example writes or recents. Keep Midnight Valley isolated.

## Tradeoffs and verification

A permanent full-size header costs space on phones. Two compact phone rows keep controls reachable without covering the charts with a sidebar. A dialog adds a click for sharing but preserves work and scroll position. Moving the example to Help adds a step while keeping the safe return path. The landscape, primary actions and charts still travel together. No change to payout math, stored formats, default audience, tour narrative or sample lifetime.

For each slice run `corepack pnpm check` and the affected Studio browser journeys from `apps/studio` with `node e2e/run.ts` and the relevant spec names. Check the feature preview with isolated accounts on desktop and phone. CI runs the full browser suite. Recheck the combined journeys after integration, especially when symbol persistence or replay changes the available views.
