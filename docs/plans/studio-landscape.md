# Studio landscape

**Status:** proposed

[Planning index](../plans.md)

**Goal** Give Studio a quiet visual connection to slot games. At normal size the header reads as a muted blue skyline. A closer look reveals tiny slot symbols where the lines dissolve.

## Decisions

1. On 2026-12-15 the owner chose C2 for the app. Preserve its wide transition, irregular rotations and faint colors. The denser C3 and C4 studies are outside this design.
2. On 2026-12-15 the owner asked to keep the original mountains and trees, the uninterrupted 03C-1b skyline and a plain particle treatment available for later swaps.

## Parallel work

Both slices can start together. Slice 1 owns a new artwork module and its tests. Slice 2 owns the existing Landscape component, frame styles and browser coverage. Use a shared contract of a decorative SVG with a compact or tall layout and a choice of C2, uninterrupted skyline or plain particles. The original mountain scene stays in the host. Slice 2 can exercise layout with the approved reference and existing scene while Slice 1 builds the artwork. Integrate Slice 1 first, then verify Slice 2 against the real renderer before merging it. No temporary stand-in ships.

## Slices

### Slice 1: Draw the skyline and dissolve

- **Status:** proposed

Mockup: [C2 at header size and enlarged](mockups/studio-landscape/1.html)

**Outcome** Contributors can render the three skyline variants in isolation. This slice leaves the live Studio default unchanged.

Use the approved mockup as the visual reference for both slices. Preserve the three stepped layers, restrained blue palette and fading edges. Around the central trough, begin to mix small, unevenly tilted sevens, cherries, stars, diamonds, hearts and the Emotiona flower into the steps. Let them spread to the right as the contours fade. Keep the left side quiet. Use the reference's fixed seed and size and opacity ranges. The enlarged crop is for inspection only.

For 03C-1b continue all three stepped lines through the right slope without symbols or particles. For plain particles keep the C2 dissolve but substitute small dots. Keep the art static, decorative and independent of game data. Reuse deterministic geometry across renders and avoid shared SVG ID collisions.

**Verify** Compare C2 against the compact reference at normal size and enlarged. Exercise all three modes with deterministic rendering tests, including repeated instances. Check that switching to plain particles removes all symbols and that 03C-1b has uninterrupted lines. Keep a copy of the reference available to Slice 2 via the plan commit when retiring this mockup.

### Slice 2: Apply C2 across Studio and retain the original scene

- **Status:** proposed

**Outcome** One internal artwork choice defaults to C2 anywhere Studio uses Landscape. A contributor can switch to any of the three alternatives without editing individual screens. Keep this choice out of account settings and saved games.

**Changes for members** Welcome, the signed-in workspace and standalone Overview show a subdued skyline instead of the mountain scene. Game controls, text, charts and navigation stay in place.

Keep the original mountains, trees, sky and optional Welcome animation intact, including reduced-motion behavior. Use the existing frame boundaries. Adapt the compact reference to tall Welcome and narrow screens with proportional symbols and a fade behind copy and controls. Keep art outside the accessibility tree and pointer interactions. Do not carry the example labels, mockup controls or enlarged detail into Studio.

**Verify** Test the host with the original scene and a fixture while the renderer is in flight. Before merge, use the integrated renderer on desktop and phone. Check Welcome, Solar Ridge with an active run, long game names and standalone Overview. Confirm C2 stays still across run changes, text remains legible and the run picker and Edit targets remain usable without overflow. Cover the static default and all alternate selections. Exercise the original animation with normal and reduced motion explicitly, replacing the browser test's assumption that every default scene has a meteor. Record the setting location and preview checks in the handoff.
