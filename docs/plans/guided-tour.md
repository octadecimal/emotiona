# Guided tour introduction

**Status:** proposed

Replanned Dec 15, 2026 against Studio at `4695e04`. Slices 1 and 2 are retired. The build records the new pick for slices 3 and 4 separately.

[Planning index](../plans.md) · [Help](studio-help.md) · [Studio navigation](studio-navigation.md) · [Saved games](saved-games.md) · [Reel strips](reel-strips.md#start-and-integration-order)

**Goal** By the eighth stop, someone who has never studied slot math can tell a friend what a game designer can make with Emotiona, how the search helped and why the result matters.

## Why

The [current tour](../../apps/studio/src/tour/Guide.tsx) introduces a sample, asks for a change to 0.031% and explains two RTP curves before it explains the job. [Help](../../apps/studio/src/help/studio-help.tsx) starts with how often a spin pays and how much. Give the tour that same starting point, then let the visitor see an idea work in the real app.

Studio now keeps separate fixed-payout and Symbols drafts and lets people switch between saved runs. The guided sample has a simpler job. Show how a designer can get exactly the mix they need while throwing away fewer results. Let the visitor see the difference between a prediction and a test before asking them to read a chart.

## Decisions

1. Introduce Emotiona gently in the voice of Help. Show people around the app and explain how genetic algorithms help before getting into advanced topics. Requested Dec 15, 2026.
2. Within the first five to eight steps, a first-time visitor with no background should understand what the app does, what it's for, how it works and why it's exciting. The desired reaction is “wow that's cool”. Requested Dec 15, 2026.
3. Withdraw the first pick and design from the finished Studio, including navigation and Game Settings. Requested Dec 15, 2026.
4. Ship the rebuilt tour before reel-strip authoring. This replaces the earlier instruction to wait for reels. Confirmed Dec 15, 2026.

## Build order

The prerequisites in decision 3 landed in `symbol-model/11` through `symbol-model/14`, `saved-games/5` and `studio-navigation/1` through `studio-navigation/3`. Start 3 and 4 together from fresh main. Use the old work only for reference. The sample has since gained its own navigation host, resize handling and measured scroll offsets.

Slice 3 owns the journey. Slice 4 can ship against today's exercise at stop 2 and the same props at stop 9. Prefer merging 4 first. The later PR must include the earlier one in its tested base and verify the complete journey on desktop and phone before merging. Both [reel entry slices](reel-strips.md#start-and-integration-order) wait for both merges (decision 4).

Keep the 13 stops and fixed-payout inputs from `symbol-model/14`. The revised order moves the exercise from stop 2 in `solar-ridge/9` and `visual-configuration/4` to stop 9. Preserve their other guarantees. Keep the existing visuals, math, services, storage and Help content.

## Slices

### Slice 1: Show why the search helps before teaching the controls

- **Status:** superseded by [Slice 3](#slice-3-show-how-a-designer-fills-the-pool)
- **Merge:** on green

Withdrawn in [#104](https://github.com/octadecimal/emotiona/pull/104). The local draft never shipped. Its navigation assumptions predate the new header.

### Slice 2: Explain what changes in the optional odds exercise

- **Status:** superseded by [Slice 4](#slice-4-explain-the-optional-odds-experiment)
- **Merge:** on green

Withdrawn in #104. [#103](https://github.com/octadecimal/emotiona/pull/103) closed without merging. Preserve its examples and test evidence for comparison.

### Slice 3: Show how a designer fills the pool

- **Status:** merged in #126
- **Merge:** on green

Midnight Valley shows how a designer collects a planned mix of payouts. The first eight stops follow a shortfall, a genetic search and a test of the new odds. Five more stops cover the optional odds exercise, playback, distributions, seed replay and Checks.

Rules:

- Keep the first eight stops read-only and move the optional 100×+ odds exercise to stop 9. This supersedes the earlier placement at stop 2 in solar-ridge/9 and visual-configuration/4.
- Keep one ordered list of stops with stable identities. Reuse the three [reference runs](../solar-ridge/reference/runs.json) and one search on Back. Discard exercise edits on every exit and keep replay within stop 12.
- Distinguish the 100,348-draw estimate from the observed fill at 101,960. Compare the two 110,000-draw runs with the original short run as baseline. Explain that the all-draw percentage includes discards and the planned payouts stay fixed.
- Keep the sample isolated. Restore the entry workspace, scroll and focus on exit. Finish reveals only the sample’s navigation with Checks selected. Export only on request.

### Slice 4: Explain the optional odds experiment

- **Status:** merged in #125
- **Merge:** on green

The [practice slider](../../apps/studio/src/tour/PlannedMixExercise.tsx) explains how the odds affect the estimated draws needed for the same payout counts. Its readout labels candidate RTP for all draws and retained RTP for kept results.

Rules:

- Start from the validated original draft wherever the exercise appears. Discard temporary changes on exit and ignore late planning responses.
- Keep the explanation outside the polite readout and give each projected value its own element. Keep the slider and tour actions reachable together at 320 × 640.
