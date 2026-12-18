# Feature showcase on Welcome and Sign-in

**Status:** active

Proposed and approved on Dec 17, 2026 to extend Emotiona Studio's static Welcome screen `WelcomeReels` hero into a shared, interactive 5-slide Feature Showcase rendered inside the twilight `<Landscape animated />` frame on both the signed-in Welcome screen and the signed-out Sign-in screen, with seamless slide and timer handoff after login. Revised after adversarial review. All 3 slices are approved for build and merge on green with strict adherence to the approved mockups.

[Planning index](../plans.md) · [Studio landscape](studio-landscape.md) · [Hosting and deployment](hosting.md) · [Studio 1.x interactive guided tour](studio-tour.md)

**Goal** Replace the decorative `<WelcomeReels />` grid on Welcome and the standalone form card on Sign-in with a shared, zero-API interactive **Feature Showcase** (tilted `-4.5deg` frosted-glass Stacked Peek Deck, compact Docked Caption Strip with Pause/Play and `‹`/`›` controls, and `28px` single-row 5-stage rail with a filling mint progress underline) across five capability slides (`Reels`, `Targets`, `Genetic`, `Generate`, `Export`), wiring Welcome directly to stage-level guided tours while preserving the `"Hide the code too"` bundle boundary, `320×640` mobile ergonomics, `onRecovery` simplicity, WCAG 2.2.2 motion controls, and seamless Sign-in to Welcome continuity.

## Why

1. **Welcome's current `<WelcomeReels />` hero communicates only one stage.** The static 5×3 reel card in [symbol-glyph.tsx](../../apps/studio/src/studio-preview/symbol-glyph.tsx) hints at reel symbols, but never previews live payout rebalancing, genetic math optimization with locked parameters, Rust seed discovery vessels, or deterministic byte-verified export packages.
2. **Sign-in currently offers no visual preview of Emotiona Studio.** First-time visitors landing on `/sign-in` see only a dark form box over an empty canvas, even though a lightweight, zero-API preview can safely sit inside the public `sign-in.html` bundle without leaking any Studio workspace, math, tour, or API code (`docs/plans/hosting.md` decision #9).
3. **Direct stage-tour discovery belongs in the Welcome hero.** Studio 1.x already ships stage-level guided tours (`"game"`, `"targets"`, `"optimize"`, `"generate"`, `"export"` in [catalog.ts](../../apps/studio/src/tour-v1/catalog.ts)), but Welcome currently exposes only the full tour button. Pairing each showcase card with a quiet `Tour this stage →` trigger lets signed-in members jump directly into the capability that caught their eye.
4. **Crossing the `sign-in.html` -> `index.html` document boundary should feel continuous.** Because `emotiona-api` keeps signed-out and signed-in bundles strictly separate (`crates/emotiona-api/src/site.rs`), signing in performs a full navigation (`window.location.replace(...)`). Carrying the active slide and elapsed timer offset in `sessionStorage` lets Welcome inherit the exact slide and progress bar mid-cycle without snapping back to Slide 01.

## Decisions

1. **Zero-API, Studio-isolated shared showcase module (`apps/studio/src/showcase/`) with automated guards:** Build `FeatureShowcaseHero`, its styles, its handoff helper, and pure SVG symbol vectors (`symbol-vectors.tsx`, shared with `SymbolGlyph`) in a self-contained directory with zero imports from `studio-preview/`, `tour-v1/`, `generation/`, `analysis/`, `export/`, `games/`, `accounts/`, or `auth/`. Enforce this boundary via an ESLint `no-restricted-imports` rule in Slice 1 and an automated `.vite/manifest.json` import-closure assertion in `apps/studio/e2e/auth.spec.ts` in Slice 3 so `"Hide the code too"` (`docs/plans/hosting.md` decision #9, `crates/emotiona-api/src/site.rs`) stays guaranteed by CI (Dec 17, 2026).
2. **Unified Stacked Peek Deck, Docked Caption Strip, and `28px` single-row 5-stage rail:** Render all five capability cards (`01 · Reels`, `02 · Targets`, `03 · Genetic Optimize`, `04 · Generate`, `05 · Verify & Export`) as tilted (`-4.5deg`) frosted dark-slate glass instrument cards (`linear-gradient(155deg, #294455d6, #101a29f2)`, `#68e5ca` mint accent, `#ffc384` amber highlights) with two peeking cards layered behind the active card, a compact translucent caption strip directly underneath (`title`, 1-2 line description, Pause/Play toggle, `‹`/`›` buttons, and Welcome-only `Tour this stage →`), and a whisper-quiet `28px` single-row 5-stage rail docked along the hero's bottom edge with a filling mint progress underline. All UI copy and mockup copy stays concise and contains **zero em dashes** (Dec 17, 2026).
3. **Reuse `<Landscape animated />` cleanly without violating `studio-landscape.md`:** Both Welcome (`host.tsx`) and Sign-in (`sign-in.tsx`, when `!onRecovery`) render `<Landscape animated />` inside `.landscape-frame`, keeping `DEFAULT_LANDSCAPE = "c2"` governed in one place ([landscape.tsx](../../apps/studio/src/landscape.tsx)). Per [studio-landscape.md](studio-landscape.md) rule #2, do NOT add a second dark gradient overlay on top of `SkylineArt` (`SkylineArt` already applies its `tall` fade once, and overlays stay specific to `data-landscape="mountains"`). Keep `<Landscape animated />` outside the stateful carousel child so slide ticks and pause toggles never re-render its 174 SVG symbols (Dec 17, 2026).
4. **Surface-specific rules, existing form fidelity, and action-first phone ergonomics:**
   - *Welcome ([host.tsx](../../apps/studio/src/studio-preview/host.tsx)):* Left side stays anchored (`Welcome to` / `Emotiona Studio` / `Design a reel game, balance its payouts, and verify every round.` + `Quick start`, `Take the tour`, conditional `Reopen draft`, `session-note`, and `sourceError`). Docked caption adds `Tour this stage →` wired to `startTour(slide.tourId)` only when `registry.tourSource` exists. At phone widths (`<= 760px`), `.welcome-copy` renders **above** the showcase deck so `Quick start` remains 100% in viewport (`ratio: 1`) at `320×640` (`apps/studio/e2e/studio-welcome.spec.ts`) with zero horizontal overflow. Keep `views.tsx` legacy `.welcome-frame` rules untouched by scoping all new Welcome hero rules under `.showcase-frame[data-surface="welcome"]` and deleting only the obsolete `.studio-preview-start` Welcome overrides and `.studio-welcome-reels` rules in `shell.css`.
   - *Sign-in ([sign-in.tsx](../../apps/studio/src/auth/sign-in.tsx)):* When `!onRecovery`, renders the frosted `.sign-in-panel` on the left and the shared showcase on the right inside a unified `<Landscape animated />` frame (`.sign-in.sign-in-showcase`), omitting `Tour this stage →`. Preserves `<h1><span className="sign-in-heading-lead">Sign in to</span> <span className="inline-block max-w-full">Emotiona Studio</span></h1>` (keeping `"Emotiona"` and `"Studio"` on one line at `320px` and `1440px` per `auth.spec.ts`), keeps `"Emotiona Studio is private. Use the account you were given."` (`sign-in.test.tsx`), keeps the existing `.name-field` input rules (`16px` text to prevent iOS focus zoom, `min-height: 44px`, native focus ring, `[aria-invalid="true"]` warning border, no invented placeholders), places the Sign-in form **first** above the showcase on phones (`<= 760px`), and keeps the plain centered `.sign-in-card` and its existing `styles.css` styling completely unchanged whenever `onRecovery` is active (Dec 17, 2026).
5. **Auto-cycle, scoped pause semantics, WCAG 2.2.2 controls, accessibility, and reduced motion:**
   - Auto-cycle every `6000ms` starting on Slide 01 (`Reels`). Clicking the active card advances to the next slide; clicking peeking card `data-pos="1"` switches directly to it; clicking `‹`/`›` or any stage tab jumps and resets the full `6000ms` cycle.
   - **Scoped pause triggers (never wrapping the left slot):** Attach hover (`pointerType === "mouse"`) and keyboard-focus (`onFocusCapture` setting `focusedWithin = target.matches(":focus-visible")` on every focus-in so a mouse click after keyboard navigation clears focus pause immediately, and `onBlurCapture` clearing when `!contains(relatedTarget)`) listeners **only** to `.showcase-deck-column` and `.showcase-stage-rail`, NEVER to `.showcase-frame` or the left slot. Autofocusing `<h1>` on Welcome/Sign-in or typing into `Username`/`Password` never freezes the carousel, and mouse clicks or touch taps on deck/tab controls never leave the carousel stuck paused. Pause on `document.hidden === true` and resume from the exact remaining millisecond.
   - **WCAG 2.2.2 Pause/Play control:** Include a compact toggle button (`⏸` / `▶`, static `aria-label="Pause feature showcase"` with `aria-pressed={userPaused}`) alongside `‹`/`›` in `.showcase-cap-nav`. Toggling Pause freezes both the auto-cycle timer (`data-paused="true"`) AND all infinite CSS card animations (`animation-play-state: paused`) for desktop, keyboard, and touch users.
   - **Clean ARIA & focus visibility:** Keep the carousel landmark (`role="region" aria-roledescription="carousel" aria-label="Emotiona Studio feature highlights"`) strictly on `.showcase-deck-column` (never wrapping the page heading or Sign-in form). Mark the decorative `.showcase-deck-stage` `aria-hidden="true"` (tabs and arrows provide full keyboard access; card clicks act as pointer shortcuts). Use `useId()`-scoped IDs connecting each roving-`tabindex` `role="tab"` (`ArrowLeft`, `ArrowRight`, `Home`, `End`) to `.showcase-caption` (`role="tabpanel"`). Keep `aria-live="off"` during passive auto-cycling and `"polite"` on manual switches. Apply inset focus rings (`outline-offset: -2px`) on `.showcase-stage-tab:focus-visible` so `.showcase-frame`'s `overflow: hidden` never clips focus indicators.
   - **Reduced motion:** Under `prefers-reduced-motion: reduce`, disable auto-cycling and continuous animations and hold statically on Slide 01 (or on the restored slide if a fresh Sign-in handoff carried an explicit slide) with a full static mint active underline and full manual switching (Dec 17, 2026).
6. **Seamless Sign-in to Welcome handoff (`sessionStorage` slide & timer continuity + in-document Welcome entrance):**
   - Preserve separate `sign-in.html` and `index.html` bundles ("Hide the code too"). Right before `window.location.replace(dest)` on explicit login submission (`!onRecovery`, skipping the mount-time already-signed-in redirect where no showcase playback occurred), if `dest` targets the Welcome landing route (`/` without `studio-preview` or `studio-draft` params), save `{ activeSlide, elapsedMs, savedAt, userPaused }` in `sessionStorage` (`emotiona:showcase:handoff`, 15-second TTL).
   - Do NOT add wall-clock navigation time to `elapsedMs`; carry exact clamped `activeSlide` (`0..4`) and `elapsedMs` (`0..cycleMs - 1`) so Welcome opens on the exact same slide and applies `animationDelay: -${elapsedMs}ms` on the resumed slide's `.showcase-tab-fill` progress bar (resetting to `0ms` on any subsequent slide change).
   - **Host-owned state, zero `sessionStorage` drift, and smooth in-document entrance:** When signed-in Welcome mounts in `StudioPreviewHost`, consume `emotiona:showcase:handoff` once into a Host `useRef` (clearing the `sessionStorage` key in `useLayoutEffect` before first paint so `studio-tour.spec.ts` pre-tour storage snapshots stay completely clean). `StudioPreviewHost` keeps the live `{ activeSlide, elapsedMs, userPaused }` synced in that `useRef` (never a module-level cache) so returning from `Tour this stage →` or exiting a Draft resumes the member's last live slide rather than replaying a stale sign-in handoff. When Welcome mounts from a fresh handoff (with `prefers-reduced-motion: no-preference`), apply a brief in-document entrance fade (`220ms`) to the Welcome copy, Saved Games, and Templates while the showcase card renders immediately at its exact restored slide and timer offset.
   - **Why cross-document `@view-transition` is set aside:** Because `index.html` loads a non-render-blocking `<script type="module">`, React 19 `createRoot().render()` commits asynchronously, and `AuthGate` renders `<main aria-busy="true">` while `fetchAccount()` resolves, empirical headless Chromium testing confirmed that cross-document `@view-transition` captures an empty new frame (`::view-transition-new(emotiona-showcase-frame)` missing) unless paired with a render-blocking `<head>` script, a `flushSync` first commit, a synchronous `AuthGate` checking shell, and `pageswap` guards on every non-handoff route. Omitting `@view-transition` keeps the architecture simple, predictable, and free of blank-frame flashes, timer rewinds, or session-expiry transition leaks (Dec 17, 2026).
7. **Approved-mockup authority and illustrative scope:** The committed HTML mockups under `docs/plans/mockups/feature-showcase/` (`2.html` for Welcome, `3.html` for Sign-in) use single-source-of-truth CSS container queries matching the app's `@media` breakpoints (`1039px`, `760px`, `375px`) across `1440px`, `1280px`, `900px`, `390px`, and `320px`. They are authoritative for the owned surfaces: `.showcase-frame`, `.showcase-left-slot`, `.showcase-deck-column`, all 5 slide cards, `.showcase-caption`, `.showcase-stage-rail`, Welcome left hero copy layout, and the frosted `.sign-in-panel` (keeping existing `.name-field` input geometry). Surrounding chrome (header, `Saved games`, `Start from a template`, `46px` Welcome buttons, and the plain `onRecovery` card) is illustrative of existing `host.tsx`, `sign-in.tsx`, and `styles.css` surfaces; builders preserve those existing components and CSS unchanged (Dec 17, 2026).

## Proposed architecture and shared contracts

### Module ownership and public-bundle boundary

| File | Owned by | Public in `sign-in.html`? | Purpose |
| --- | --- | --- | --- |
| `apps/studio/src/showcase/symbol-vectors.tsx` | Slice 1 | Yes (pure SVG JSX) | Shared vector icon definitions (`🍒`, `🍋`, `🔔`, `⭐`, `💎`, `7️⃣`) imported by both `FeatureShowcase` and `studio-preview/symbol-glyph.tsx` |
| `apps/studio/src/showcase/handoff.ts` | Slice 1 | Yes (pure TS helper) | `saveShowcaseHandoff`, `peekShowcaseHandoff`, `clearShowcaseHandoff`, `isWelcomeHandoffDestination`, TTL (`15_000ms`), strict clamping |
| `apps/studio/src/showcase/feature-showcase.tsx` | Slice 1 | Yes (zero Studio/API imports) | `FeatureShowcaseHero` (keeps `<Landscape animated />` memoized outside carousel state), `SHOWCASE_SLIDES`, `ShowcaseTourStageId`, `ShowcasePlaybackSnapshot`, 5 inline SVG + HTML slide visuals, stacked deck, docked caption with Pause toggle + `‹`/`›`, `28px` stage rail |
| `apps/studio/src/showcase/feature-showcase.css` | Slice 1 | Yes | Self-contained `.showcase-frame` custom property bindings to `--color-*`, deck/card/caption/rail rules, `animation-play-state: paused` for all card & progress animations, inset focus rings, responsive `@media` rules (`1039px`, `760px`, `375px`), reduced-motion overrides, and subtle in-document Welcome entrance fade |
| `apps/studio/src/studio-preview/host.tsx` + `shell.css` + `symbol-glyph.tsx` | Slice 2 | **No** (private in `index.html`) | Mounts `FeatureShowcaseHero` (`surface="welcome"`) with `onTourStage={registry.tourSource ? startTour : undefined}`, consumes and clears `emotiona:showcase:handoff` once into a Host `useRef`, persists live slide across tours/drafts, deletes obsolete `.studio-preview-start` welcome overrides & `WelcomeReels` |
| `apps/studio/src/auth/sign-in.tsx` + `styles.css` | Slice 3 | Yes | Renders unified `<Landscape animated />` + `.sign-in-panel` + `FeatureShowcaseHero` (`surface="sign-in"`) when `!onRecovery`, keeps plain `.sign-in-card` unchanged when `onRecovery`, saves handoff on explicit Welcome login submit |

### Shared `FeatureShowcaseHero` contract

```ts
export type ShowcaseTourStageId =
  | "game"
  | "targets"
  | "optimize"
  | "generate"
  | "export";

export interface ShowcaseSlideSpec {
  readonly index: number;
  readonly number: string;      // "01" .. "05"
  readonly railLabel: string;   // "Reels" | "Targets" | "Genetic" | "Generate" | "Export"
  readonly cardTag: string;     // "01 · Reels" .. "05 · Verify & Export"
  readonly cardPill: string;    // "3× Diamond · 10×" .. "Verified"
  readonly title: string;
  readonly description: string;
  readonly tourId: ShowcaseTourStageId;
}

export interface ShowcasePlaybackSnapshot {
  readonly activeSlide: number;     // integer 0..4
  readonly elapsedMs: number;       // clamped 0..(cycleMs - 1)
  readonly userPaused: boolean;
}
```

- **Render isolation:** `FeatureShowcaseHero` renders `<section className="landscape-frame showcase-frame" data-surface={surface}>` with a memoized `<Landscape animated />` sibling and `<div className="showcase-left-slot">{children}</div>`, while `<FeatureShowcaseDeck>` owns all slide, timer, hover, focus, and pause state and renders both `.showcase-deck-column` and `.showcase-stage-rail` (using CSS Grid areas `"left deck" / "rail rail"` on desktop and `"left" / "deck" / "rail"` on phones). Slide ticks and pause changes therefore never re-render `<Landscape />` or `{children}`.
- **Props on `FeatureShowcaseHero`:**
  - `surface: "welcome" | "sign-in"`
  - `children: ReactNode` (left hero slot)
  - `onTourStage?: (tourId: ShowcaseTourStageId) => void` (when provided, renders `Tour this stage →` in the docked caption strip)
  - `initialSnapshot?: ShowcasePlaybackSnapshot | null` (restored slide, elapsed progress offset, and explicit pause state)
  - `snapshotRef?: React.RefObject<(() => ShowcasePlaybackSnapshot) | null>` (null-safely invoked via `snapshotRef.current?.()` before login redirect or Host unmount)
  - `onSnapshotChange?: (snapshot: ShowcasePlaybackSnapshot) => void` (keeps Host ref synced on slide/pause updates)
  - `cycleMs?: number` (defaults to `6000`)

### Exact 5-slide specification (zero em dashes)

| # | Rail label | Card tag | Card pill | Caption title | Caption description | Tour ID |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | `Reels` | `01 · Reels` | `3× Diamond · 10×` | `Author strips, paylines & features` | `Build cyclic reels, paytables, and Free Spins backed by real game rules.` | `"game"` |
| 02 | `Targets` | `02 · Targets` | `96.00% RTP` | `Shape your payout curve live` | `Set RTP, hit rate, and volatility tiers with automatic sibling balancing.` | `"targets"` |
| 03 | `Genetic` | `03 · Genetic Optimize` | `Gen 32 · Δ 0.04%` | `Evolve math with genetic search` | `Mutate and combine unlocked parameters across generations while locks hold.` | `"optimize"` |
| 04 | `Generate` | `04 · Generate` | `18.4k seeds/s` | `Discover replayable seed pools` | `Rust search fills every quota vessel with real, diverse seeds.` | `"generate"` |
| 05 | `Export` | `05 · Verify & Export` | `Verified` | `Ship verified, replayable packages` | `Re-verify serialized archives before download for exact client replay.` | `"export"` |

### CSS tokens & cascade rules

- Define all showcase variables on `.showcase-frame` mapped directly to existing `styles.css` tokens (`--color-canvas`, `--color-card`, `--color-input`, `--color-foreground`, `--color-secondary`, `--color-muted`, `--color-action`, `--color-action-ink`, `--color-warning`) with hex fallbacks. Never reference `--studio-*` or `--preview-*` inside `feature-showcase.css`.
- Scope Welcome hero overrides strictly to `.showcase-frame[data-surface="welcome"]` and remove the superseded `.studio-preview-start .welcome-frame`, `.studio-preview-start .welcome-copy`, `.studio-welcome-lead`, `.studio-preview-start .welcome-copy h1`, and `.studio-welcome-reels*` blocks from [shell.css](../../apps/studio/src/studio-preview/shell.css) (`lines 1596-1707`, `1835-1859`) so legacy `views.tsx` and `landscape.spec.ts` remain untouched.
- Scope Sign-in hero layout strictly to `.sign-in.sign-in-showcase` and `.showcase-frame[data-surface="sign-in"]`, keeping `.name-field` (`16px` font size, `44px` height, native focus ring, `[aria-invalid="true"]` warning border) and recovery `.sign-in` / `.sign-in-card` rules in [styles.css](../../apps/studio/src/styles.css) intact.

## Slices

### Slice 1: Shared FeatureShowcase component, 5 slide visuals, auto-cycle engine, and handoff primitives

- **Status:** merged in #288
- **Merge:** on green

Extracted pure SVG vector symbol definitions into `apps/studio/src/showcase/symbol-vectors.tsx` (re-imported by `symbol-glyph.tsx` with `SymbolGlyph` unit coverage in `symbol-glyph.test.tsx`), added an ESLint `no-restricted-imports` boundary guard for `apps/studio/src/showcase/**/*.{ts,tsx}`, and implemented the self-contained `FeatureShowcaseHero`, all five inline SVG/HTML slide visuals (`01 · Reels`, `02 · Targets`, `03 · Genetic Optimize`, `04 · Generate`, `05 · Verify & Export`), `feature-showcase.css`, and `handoff.ts` (`saveShowcaseHandoff`, `peekShowcaseHandoff`, `clearShowcaseHandoff`, `isWelcomeHandoffDestination`) with full Vitest unit test coverage.

Rules:

- Keep `apps/studio/src/showcase/` isolated from `studio-preview`, `tour-v1`, `generation`, `analysis`, `export`, `games`, `accounts`, and `auth` (enforced by ESLint `no-restricted-imports`), and keep `<Landscape animated />` memoized outside the stateful carousel child so slide ticks and pause toggles never re-render skyline symbols.
- Keep mouse hover and `:focus-visible`-gated focus pause listeners scoped strictly to `.showcase-deck-column` and `.showcase-stage-rail` (never wrapping `.showcase-frame` or `.showcase-left-slot`), keep WCAG 2.2.2 Pause (`aria-label="Pause feature showcase"`, `aria-pressed`) freezing both the progress underline and infinite card animations, and keep all showcase UI copy free of em dashes.

### Slice 2: Welcome hero Feature Showcase and stage tour wiring

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 1

Mockup: [Welcome hero Feature Showcase (desktop and phone)](mockups/feature-showcase/2.html)

**Outcome** Replace `<WelcomeReels />` on the signed-in Welcome screen with `FeatureShowcaseHero` (`surface="welcome"`), wire `Tour this stage →` directly to `startTour(slide.tourId)`, preserve live slide state in a Host ref across tours and drafts, remove obsolete `WelcomeReels` and superseded `shell.css` Welcome rules, and match `2.html` across `1440px`, `1280px`, `900px`, `390px`, and `320×640`.

**Changes for members** Signed-in members landing on Welcome see the interactive 5-slide Feature Showcase floating over the twilight skyline beside `Quick start` and `Take the tour`, can pause/browse all five stages via the deck, arrows, or slim bottom rail, and can launch any stage's interactive guided tour directly from `Tour this stage →` (returning to the exact same showcase slide when ending the tour). On phones, `Quick start` and `Take the tour` remain immediately visible at the top of the screen above the showcase.

The slice covers:

- **Welcome hero integration & Host slide persistence** in [host.tsx](../../apps/studio/src/studio-preview/host.tsx) and [shell.css](../../apps/studio/src/studio-preview/shell.css):
  - When `StudioPreviewHost` mounts on Welcome, lazily peek `peekShowcaseHandoff()` once into `showcaseSnapshotRef = useRef<ShowcasePlaybackSnapshot | null>(...)` and clear `emotiona:showcase:handoff` in `useLayoutEffect` before first paint (guaranteeing zero `sessionStorage` drift in `studio-tour.spec.ts` and surviving React 19 `<StrictMode>` without module-level caches). Keep `showcaseSnapshotRef.current` synced with live slide/pause updates so returning from `Tour this stage →` or exiting a Draft restores the member's live slide instead of resetting or replaying a stale sign-in handoff.
  - Replace `<section className="landscape-frame welcome-frame"><Landscape animated /><WelcomeReels />...</section>` with `<FeatureShowcaseHero surface="welcome" initialSnapshot={showcaseSnapshotRef.current} onSnapshotChange={(next) => { showcaseSnapshotRef.current = next; }} onTourStage={registry.tourSource ? startTour : undefined}>...</FeatureShowcaseHero>`, keeping `Welcome to`, `<h1>Emotiona Studio</h1>` (`ref={choiceHeading}` focus preserved without pausing the showcase), purpose copy, `46px` `Quick start` / `Take the tour` (`data-tour="welcome-take-tour"`) / conditional `Reopen draft`, `session-note`, and `sourceError` alert intact. Apply the subtle `220ms` in-document entrance fade to Welcome copy, Saved Games, and Templates only when arriving from a fresh handoff (disabled under reduced motion).
  - Remove obsolete `.studio-preview-start .welcome-frame`, `.studio-preview-start .welcome-copy`, `.studio-welcome-lead`, `.studio-preview-start .welcome-copy h1`, and `.studio-welcome-reels*` rules from `shell.css` (`lines 1596-1707` and `1835-1859`) while leaving `views.tsx` and `landscape.spec.ts` styles untouched.
- **Cleanup of obsolete `WelcomeReels`** in [symbol-glyph.tsx](../../apps/studio/src/studio-preview/symbol-glyph.tsx) and [symbol-glyph.test.tsx](../../apps/studio/src/studio-preview/symbol-glyph.test.tsx): remove `WelcomeReels` and its obsolete random-timer test while preserving Slice 1's `SymbolGlyph` unit suite.
- **Responsive fidelity & E2E coverage** in [studio-welcome.spec.ts](../../apps/studio/e2e/studio-welcome.spec.ts) and [studio-tour.spec.ts](../../apps/studio/e2e/studio-tour.spec.ts): verify `Quick start` stays 100% in viewport (`ratio: 1`) at `320×640`, zero horizontal overflow at `320px`, `390px`, `1280px`, and `1920px`, every showcase card satisfies `scrollHeight <= clientHeight` across all 5 slides at desktop and `320px` phone widths, auto-cycling advances on Welcome even with `choiceHeading` focused (using `emulateMedia({ reducedMotion: "no-preference" })` for phone auto-cycle checks since `narrow-phone` forces reduced motion), Pause/Play stops cycling, `Tour this stage →` launches the matching stage tour (`"game"`, `"targets"`, `"optimize"`, `"generate"`, `"export"`), ending the tour returns to the **same** showcase slide, and `sessionStorage`/`localStorage` stay identical before and after the tour.

**Verify** Run `corepack pnpm check`, `corepack pnpm exec nx run studio:e2e -- studio-welcome.spec.ts`, `corepack pnpm exec nx run studio:e2e -- studio-tour.spec.ts`, and `corepack pnpm exec nx run studio:e2e -- landscape.spec.ts`. Start a local worktree preview exposed over Tailscale and include side-by-side captures comparing live Welcome against `docs/plans/mockups/feature-showcase/2.html` at `1440px`, `1280px`, `900px`, `390px`, and `320×640` (including Slide 01 Reels, Slide 03 Genetic Optimize, Reopen draft, Paused, and Reduced motion states) before requesting owner approval.

### Slice 3: Sign-in Feature Showcase, bundle isolation, and seamless Sign-in to Welcome handoff

- **Status:** proposed
- **Merge:** on green
- **Depends on:** Slice 2

Mockup: [Sign-in Feature Showcase and recovery layout (desktop and phone)](mockups/feature-showcase/3.html)

**Outcome** Upgrade the signed-out Sign-in screen into a unified twilight `<Landscape animated />` hero frame pairing the frosted `.sign-in-panel` with `FeatureShowcaseHero` (`surface="sign-in"`, no `Tour this stage →`), keep `onRecovery` on the plain centered recovery card unchanged, wire seamless Sign-in to Welcome `sessionStorage` handoff, enforce `"Hide the code too"` manifest closure in automated tests, and match `3.html` across `1440px`, `1280px`, `900px`, `390px`, and `320px`.

**Changes for members** Visitors arriving at `/sign-in` immediately see Emotiona Studio's five-stage interactive Feature Showcase next to the sign-in form (or directly below the sign-in form on phones so returning members sign in without scrolling). Typing credentials never freezes the showcase. Immediately after signing in, the active slide and progress timer carry straight onto the Welcome screen without resetting or restarting the carousel. Expired-session in-tab recovery (`onRecovery`) remains a clean, distraction-free centered card.

The slice covers:

- **Sign-in hero & recovery branching** in [sign-in.tsx](../../apps/studio/src/auth/sign-in.tsx) and [styles.css](../../apps/studio/src/styles.css):
  - When `!onRecovery`, render `<main className="sign-in sign-in-showcase">` containing `<FeatureShowcaseHero surface="sign-in" snapshotRef={showcaseSnapshotRef}>` with `.sign-in-panel` in the left slot, preserving `<h1><span className="sign-in-heading-lead">Sign in to</span> <span className="inline-block max-w-full">Emotiona Studio</span></h1>` (single-line `"Emotiona Studio"` at `320px` and `1440px`), lead text `"Emotiona Studio is private. Use the account you were given."`, existing `.name-field` input rules (`16px` font, `min-height: 44px`, native focus ring, `[aria-invalid="true"]` border, no invented placeholders), notice banner (`expired` / `signed-out`), error alerts (`invalid` / `limited` / `failed` / `unreachable` / `cookies`), submitting state (`"Signing in…"`), and focus behavior.
  - When `onRecovery` is set, keep the existing plain centered `<main className="sign-in"><section className="sign-in-card">...</section></main>` and its existing `styles.css` styling unchanged (no `<Landscape />`, no `FeatureShowcaseHero`).
  - Immediately before `window.location.replace(dest)` on **explicit login submit** (only when `!onRecovery` and `isWelcomeHandoffDestination(dest)`, skipping the mount-time already-signed-in auto-redirect), call `saveShowcaseHandoff(showcaseSnapshotRef.current?.())`.
- **Automated bundle-isolation & E2E verification** in [sign-in.test.tsx](../../apps/studio/src/auth/sign-in.test.tsx) and [auth.spec.ts](../../apps/studio/e2e/auth.spec.ts):
  - Unit tests verifying showcase renders when `!onRecovery`, auto-cycles even while `h1` or `Username` is focused, omits `Tour this stage →`, hides showcase when `onRecovery` is set, and writes `emotiona:showcase:handoff` on explicit Welcome login only (not on deep links or already-signed-in redirects).
  - Extend `auth.spec.ts` release-server test to walk `.vite/manifest.json`'s `sign-in.html` import closure and assert zero Studio workspace/tour/math/API chunks appear in the public set.
  - Extend `auth.spec.ts` to verify Sign-in layout at `320px`, `390px`, `1280px`, and `1440px` (single-line `"Emotiona Studio"` heading, form above showcase on phones, `scrollHeight <= clientHeight` on all 5 cards, zero horizontal overflow), deep-link login does not replay a stale handoff on Welcome later, and end-to-end Sign-in -> Welcome handoff (using Playwright clock or inspecting the saved snapshot to assert Welcome opens on the exact saved slide and elapsed progress bar offset with `emotiona:showcase:handoff` already cleared from `sessionStorage`).

**Verify** Run `corepack pnpm check`, `corepack pnpm exec nx run studio:e2e -- auth.spec.ts`, `corepack pnpm exec nx run studio:e2e -- studio-welcome.spec.ts`, `corepack pnpm exec nx run studio:e2e -- studio-tour.spec.ts`, and `cargo test -p emotiona-api site::tests`. Start a local worktree preview exposed over Tailscale and include side-by-side captures comparing live Sign-in against `docs/plans/mockups/feature-showcase/3.html` at `1440px`, `1280px`, `900px`, `390px`, and `320px` (Default, Expired notice, Error alert, Recovery plain card, Paused, and Reduced motion) plus a verified Sign-in -> Welcome handoff walkthrough before requesting owner approval.

## Considered and set aside

- **CSS cross-document `@view-transition { navigation: auto; }` across `sign-in.html` -> `index.html`:** Tested in headless Chromium during adversarial review; because `index.html` uses a non-render-blocking module script, async `createRoot().render()`, and an async `AuthGate` session check, the browser captures `pagereveal` before Welcome exists (fading out the old card to a blank page before Welcome pops in) unless paired with a render-blocking `<head>` script, `flushSync`, a duplicate checking shell in `gate.tsx`, and `pageswap` guards on sign-out and session expiry. `sessionStorage` slide + timer handoff with an optional in-document Welcome entrance fade achieves crisp continuity without that fragile complexity.
- **Merging `sign-in.html` and `index.html` into one SPA for zero-reload transitions:** Would violate `"Hide the code too"` (`docs/plans/hosting.md` decision #9) by shipping Studio workspace code to unauthenticated visitors. Keeping bundles 100% separate with `sessionStorage` handoff preserves the security boundary.
- **Placing the Stacked Peek Deck above `Welcome` copy at `320px` phone width:** Ordering the tilted deck + caption above `.welcome-copy` would push `Quick start` below the `640px` fold and fail `studio-welcome.spec.ts` (`ratio: 1` at `320×640`). Action-first ordering keeps `Quick start` immediately tappable and matches Sign-in's form-first phone layout.
- **Adding a second dark overlay over `SkylineArt` (`C2`):** Would contradict [studio-landscape.md](studio-landscape.md) rule #2 ("Let `SkylineArt` size its symbols and apply its fade once. Keep the overlay... specific to mountains") and wash out the subtle skyline dissolve.
- **Binding pause-on-hover/focus to the outer hero frame:** Both Welcome (`choiceHeading`) and Sign-in (`h1` / `Username`) autofocus inside the left slot on mount, which would keep the carousel permanently paused from first paint. Scoping pause triggers to `.showcase-deck-column` and `.showcase-stage-rail` and gating focus pause on `:focus-visible` avoids both first-paint freeze and click/tap sticky pause.
- **Permanent `aria-live="polite"` on the auto-cycling caption strip:** Announcing slide changes every 6 seconds while a visitor types credentials or browses Saved Games disrupts screen-reader users. Keeping `aria-live="off"` during passive auto-cycling and `"polite"` only on manual switches follows WAI-ARIA carousel guidance.

## Risks

- **Accidental Studio code leakage into `sign-in.html`'s public Vite manifest closure:** Mitigated by keeping `apps/studio/src/showcase/` dependency-free, enforcing an ESLint `no-restricted-imports` rule in Slice 1, and walking `.vite/manifest.json`'s `sign-in.html` import closure in `auth.spec.ts` in Slice 3.
- **Card internal vertical clipping or horizontal overflow at `320px`:** Mitigated by sizing the deck stage (`296×210` desktop, `272×200` phone, `242×192` narrow phone) with `white-space: nowrap` card headers, reserving 2-line caption title height at `<= 375px` to stop layout shift, and asserting `card.scrollHeight <= card.clientHeight` across all 5 slides and `documentElement.scrollWidth <= viewportWidth` in E2E tests.
- **`sessionStorage` snapshot drift in `studio-tour.spec.ts` or stale handoff replay:** Mitigated by clearing `emotiona:showcase:handoff` in `StudioPreviewHost`'s `useLayoutEffect` before first paint, storing live Welcome slide state in a `StudioPreviewHost` `useRef` (zero module-level cache), and writing handoff only on explicit Welcome logins.
