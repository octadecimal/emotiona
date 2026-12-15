# Studio landscape

**Status:** proposed

[Planning index](../plans.md)

The owner selected the design and requested both slices for batch coordination. The build coordinator records their status and merge policy separately.

**Goal** Give Studio a quiet visual connection to slot games. At normal size the header reads as a muted blue skyline. A closer look reveals tiny slot symbols where the lines dissolve.

## Decisions

1. On 2026-12-15 the owner chose C2 for the app. Preserve its wide transition, irregular rotations and faint colors. The denser C3 and C4 studies are outside this design.
2. On 2026-12-15 the owner asked to keep the original mountains and trees, the uninterrupted 03C-1b skyline and a plain particle treatment available for later swaps.

## Parallel work

Both slices can start together. Slice 1 owns a new artwork module and its tests. Slice 2 owns the existing Landscape component, frame styles and browser coverage. Slice 1 exports `SkylineArt` from `apps/studio/src/skyline-art.tsx` with required props `variant: "c2" | "skyline" | "particles"` and `layout: "compact" | "tall"`. Slice 2 owns the typed default in `apps/studio/src/landscape.tsx`, which also accepts `"mountains"` to render the existing scene. Slice 2 can exercise layout with the approved reference and existing scene while Slice 1 builds the artwork. Integrate Slice 1 first, then verify Slice 2 against the real renderer before merging it. No temporary stand-in ships.

## Slices

### Slice 1: Draw the skyline and dissolve

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [C2 at header size and enlarged](mockups/studio-landscape/1.html)

**Outcome** Contributors can render the three skyline variants in isolation. This slice leaves the live Studio default unchanged.

Use the approved mockup as the visual reference for both slices. Preserve the three stepped layers, restrained blue palette and fading edges. Around the central trough, begin to mix small, unevenly tilted sevens, cherries, stars, diamonds, hearts and the Emotiona flower into the steps. Let them spread to the right as the contours fade. Keep the left side quiet. Use the reference's seed 731, random draw order and size and opacity ranges. The enlarged crop is for inspection only.

For 03C-1b continue all three stepped lines through the right slope without symbols or particles. For plain particles keep the C2 dissolve but substitute one small dot at each accepted symbol position. Keep the art static, decorative and independent of game data. Reuse deterministic geometry across renders and avoid shared SVG ID collisions.

**Verify** Use an isolated test fixture to render the SVG in a browser. Compare C2 against the compact reference at normal size and enlarged. Exercise all three modes with deterministic rendering tests, including repeated instances. Check that switching to plain particles removes all symbols and that 03C-1b has uninterrupted lines. When retiring the mockup, include the merged plan SHA in the handoff. Slice 2 can recover the reference with `git show <plan-sha>:docs/plans/mockups/studio-landscape/1.html`.

### Slice 2: Apply C2 across Studio and retain the original scene

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** One internal artwork choice defaults to C2 anywhere Studio uses Landscape. A contributor can switch to any of the three alternatives without editing individual screens. Keep this choice out of account settings and saved games.

**Changes for members** Welcome, the signed-in workspace and standalone Overview show a subdued skyline instead of the mountain scene. Game controls, text, charts and navigation stay in place.

Keep the original mountains, trees, sky and optional Welcome animation intact, including reduced-motion behavior. Use the existing frame boundaries. Adapt the compact reference to tall Welcome and narrow screens with proportional symbols and a fade behind copy and controls. Scope the existing overlay and phone crop to the mountain scene. Apply the skyline fade once. For 03C-1b extend all contours across the frame and fade only at the outer edges. In both layouts scale the steps to fit while preserving glyph proportions. Keep art outside the accessibility tree and pointer interactions. Do not carry the example labels, mockup controls or enlarged detail into Studio.

**Verify** Test the host with the original scene and a fixture while the renderer is in flight. Merge only after Slice 1 has merged and the following checks pass. Use the integrated renderer on desktop and phone. Check Welcome, Solar Ridge with an active run, long game names, standalone Overview and the Playback preview. Confirm C2 stays still across run changes, text remains legible and the run picker and Edit targets remain usable without overflow. Cover the static default and all alternate selections. Exercise the original animation with normal and reduced motion explicitly, replacing the browser test's assumption that every default scene has a meteor. Record the setting location and preview checks in the handoff.

### Slice 3: Profile the C2 skyline during run changes

- **Status:** proposed
- **Depends on:** Slice 2

**Outcome** Determine whether the 174 symbols in the [C2 artwork](https://github.com/octadecimal/emotiona/pull/88) affect responsiveness in the integrated Studio. No slowdown has been confirmed. Keep the static SVG as the default while measuring.

**Verify** On desktop and a physical phone, record the device, browser, viewport and build. Switch repeatedly between the same completed runs with C2 and with the uninterrupted 03C-1b skyline. Compare time from selection to the next paint, dropped frames and time spent rendering or painting the artwork. Record whether the unchanged skyline renders again and whether any difference is reproducible.

If the traces show a repeatable cost that affects interaction, recommend whether to compare a transparent WebP generated at build time while retaining the editable SVG generator. A format change and a possible particle animation are separate decisions.
