# Guided tour introduction

**Status:** active

Expanded Dec 15, 2026 after the owner approved a three-section outline and asked the Emotiona batch to prioritize it. Slices 1–4 record the earlier tour work. Slices 5–9 deliver the expanded tour.

[Planning index](../plans.md) · [Help](studio-help.md) · [Studio navigation](studio-navigation.md) · [Saved games](saved-games.md) · [Reel strips](reel-strips.md#start-and-integration-order)

**Goal** A first-time visitor can explain what Emotiona helps slot designers make, predict how a draw fills a bucket, and follow Midnight Valley from a payout plan to a verified result they know how to save or share.

## Why

The [current tour](../../apps/studio/src/tour/Guide.tsx) introduces Midnight Valley on the first card, reaches a 5,442-result shortfall on the fourth and defines a seed on the twelfth. [Help](../../apps/studio/src/help/studio-help.tsx) starts with how often a spin pays and how much. Give the first two sections that same plain-language starting point and let the example apply those ideas.

Studio also supports Symbols, mixed run histories, portable replays, and shared games. A longer Midnight Valley example can show where these fit after the visitor understands the purpose of a pool.

## Decisions

1. Introduce Emotiona gently in the voice of Help. Show people around the app and explain how genetic algorithms help before getting into advanced topics. Requested Dec 15, 2026.
2. Within the first five to eight steps, a first-time visitor with no background should understand what the app does, what it's for, how it works and why it's exciting. The desired reaction is “wow that's cool”. Requested Dec 15, 2026. Under decision 5, the first seven cards teach the concepts and the example shows the payoff when the second run succeeds.
3. Withdraw the first pick and design from the finished Studio, including navigation and Game Settings. Requested Dec 15, 2026.
4. Ship the rebuilt tour in slices 3 and 4 before starting reel-strip authoring. Confirmed Dec 15, 2026. Both slices shipped before the reel build started.
5. Teach three sections in order: What is Emotiona, a bit more about how it works, and the Midnight Valley example. Define seeds, buckets, odds and genetic search before the example uses them. Let the example take more cards to cover the full Studio workflow. Approved Dec 15, 2026.
6. Prioritize the expanded tour in the Emotiona batch and merge its slices on green. Approved Dec 15, 2026.

## Build order

Start slices 5, 6 and 7 together. Slice 5 owns Guide, Sample, the card order and the fixed-payout workspace. Slices 6 and 7 own separate demonstrations with their own data. Each scene supplies stable card IDs and ordered target selectors scoped to its own root. On card entry the scene prepares the requested view, signals readiness once the target is visible, and lets the guide take focus. Preparation accepts the guide’s cancellation signal. Scene exit clears temporary interactions and aborts pending work. Slice 5 builds the controller to that contract and slice 8 connects the scenes to it. Slices 6 and 7 each mount their scene through a test-only entry excluded from release builds. This leaves the fixed-payout tour usable while the other scenes are built. Slice 9 inserts reel strips after Symbols once both the extended tour and live reel authoring are available.

The fixed-payout, Symbols and saved-game surfaces are available from `guided-tour/3`, `guided-tour/4`, `symbol-model/14`, `saved-games/5` and `studio-navigation/3`. The earlier reel prerequisite referred to merged tour slices 3 and 4. The running reel build can continue while the tour takes priority for ready dispatches. Watch for overlap in `workspace.tsx`, Guide, Sample, Help and the Studio browser journeys. Remove old stop-count assumptions early in slice 5. For overlapping changes, the later PR incorporates the earlier merge and exercises the tour on its resulting base. Reel enablement should verify whichever tour has landed by then. [Reel-strip build order](reel-strips.md#start-and-integration-order)

Use stable card identities and show the current section and card progress in compact text that fits at 320 px. Keep one teaching idea per card and make the guided path navigable through its own controls. Use the existing visual treatment and tour motion behavior. Midnight Valley stays isolated and temporary from entry through Finish. Explicit return restores the prior workspace, scroll and focus, with paused work still paused. Start no personal save, sharing change or download from navigation alone. Keep the plan, generation, search and comparison math in Studio's existing services and displays.

For each implementation slice, run `corepack pnpm check` and the affected Studio browser journeys before pushing. Verify an isolated feature-worktree preview at desktop and phone widths, share its test URLs and brief checklist, and keep it running through CI. Use each demonstration’s test-only entry until slice 8 connects it to the tour.

## Approved card outline

The card titles describe what each stop teaches. Final copy should use short sentences and explain on-screen terms in the same card where they first matter.

#### What is Emotiona?

1. **What does Emotiona help you design?** Decide how often a slot pays and how much. Emotiona helps build and test that mix of results.
2. **What are we making?** Introduce the pool as the collection of results to keep. A 3× payout pays three credits for every credit played.
3. **What do you do in Studio?** Set the mix, generate possible results, and check whether enough of each kind were collected.

#### A bit more about how it works

1. **A seed lets you replay a result.** Each draw uses a starting number. The same seed and settings recreate the same result.
2. **Buckets give results a place to go.** A 3× payout fills a spot in the 2–5× bucket. If that bucket needs two, a third cannot fill a different bucket's empty spot.
3. **Odds affect how long it takes.** The plan says what to keep. The odds say how likely each payout is on a draw. One hard-to-fill bucket can hold up the pool.
4. **How does a genetic algorithm help?** Estimate which sets of odds could fill the pool faster, mix promising sets, make small random changes and repeat. Keep the planned counts fixed.

#### An example case — Midnight Valley

Build the first pool.

1. **Set the goal.** Collect 100,000 results in 110,000 draws. Explain hit rate, return to player (RTP) and volatility in plain language in Targets.
2. **Turn the targets into a plan.** See the planned payout counts. Try the odds slider and see how changing one chance affects the estimated draws.
3. **Watch the first run.** Pause and scrub the 110,000-draw Playback. Follow a bucket as it fills, then see an extra result count toward all draws while the kept count stays fixed.
4. **Find what’s missing.** See the 5,442-result shortfall in Overview, compare drawn and kept results, and follow one deficit to the bucket for 3× payouts.

Improve and inspect the result.

5. **Search for better odds.** Follow Optimize and read its result as a prediction.
6. **Test it and compare.** Run the new odds with the same 110,000-draw limit, compare the observed fill at 101,960 with the short run, and use Run to revisit either result.
7. **Follow one spin.** Open the earlier reference run with more draws to inspect a rare payout. Filter kept and discarded results in Buckets, find the seed that paid 150×, and replay its original draw.
8. **Swap a result and undo it.** Exchange two eligible seeds with the same payout, see the history and recognize why the counts stay fixed, then undo the edit.

Build a version with symbols.

9. **Give Midnight Valley a symbol grid.** Show where the grid, symbol frequencies and awards come from in Configure symbols.
10. **See two ways to win.** Use one example grid to explain matches on Lines and matching symbol counts anywhere in Any Pays.
11. **Read the forecast, then generate.** Show what the rules are expected to produce, identify estimates, see how planned counts are fitted, then inspect a generated seed and its awards.
12. **Improve the symbol version.** Test a new set of symbol frequencies in a separate run and compare actual payouts with the source Symbols run and the fixed-payout version.

Check, keep and share the work.

13. **Check the finished pool.** See why the completed run passes and what a failed check points to on the original short run.
14. **Export and reopen a run.** See the difference between a pool and a diagnostic export. Use Open replay to recreate and verify a sample result from its file.
15. **Pick up where you left off.** Show what autosave keeps in a personal game, how Open game restores an earlier workspace, and where to find previous runs.
16. **Share a result.** Show where the owner chooses visibility in Game Settings, what a signed-in reader sees in a public game, and how Copy run creates an independent copy.

Finish by pointing people to Help and Explore Solar Ridge for practice. Insert the reel-strip walkthrough after Symbols once reel authoring is available in Studio.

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

### Slice 5: Teach the basics and rebuild the fixed-payout journey

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3, Slice 4

Picked for a build by the user on 2026-12-15.

**Outcome** Deliver the first two sections and the fixed-payout part of the example through Checks. Own Guide, Sample, the tour sequence and existing fixed-payout journey coverage. Reuse the three [reference runs](../solar-ridge/reference/runs.json) and the existing odds exercise. Introduce terms with small examples before showing a live Spotlight target that uses them.

**Changes for members** The tour starts with what Studio makes and how it works. In Midnight Valley, follow a shortfall to a bucket, test better odds, replay a seed, and try a reversible swap before checking the pool.

**Rules** Use the short reference run for the first Playback, Overview and failed Checks. Use it as the search source and comparison baseline against the optimized 110,000-draw run. Label 100,348 as the estimate and 101,960 as the observed fill. Introduce the 500,000-draw reference run when the visitor switches to it for seed 50,430 and use a temporary copy of that run for the swap. Leave the slider and swap optional. Discard edits on exit from each card, including Back, Skip, or Return, and ignore stale responses. The reference runs stay intact and Finish shows the optimized fixed-payout run’s Checks.

**Verify** Walk the fixed-payout journey on desktop and phone. Assert the seed, budget, planned counts, estimate, observed fill and final checks against the reference runs. Interrupt the first and optimized generation, search and comparison and check retry. Exercise the slider reset, replay, swap and undo. Leave the swap without undoing, go Back and Next, and verify Compare and Checks still match the reference. Back reuses prepared runs and search results. Update `tour.spec.ts`, `saved-games.spec.ts`, `mixed-saves.spec.ts` and `symbol-workflow.spec.ts` to use stable card identities or visible card labels instead of the old stop count.

### Slice 6: Demonstrate Symbols with a second version of Midnight Valley

- **Status:** in progress
- **Merge:** on green
- **Depends on:** symbol-model/14

Picked for a build by the user on 2026-12-15.

**Outcome** Build the four Symbols cards as a standalone tour-local scene. Reuse the shipped Symbols editor presentations and verified, deterministic example data. Give the organizer scenes with stable identities and targets. Keep sample Settings and any temporary interactions local to the scene. Work in parallel with slice 5 by leaving Guide and Sample integration to slice 8.

**Changes for members** See how a symbol grid, weights and awards produce payouts. Explore the same grid under Lines and Any Pays, read a forecast, inspect a seed, and compare a tested symbol variant.

**Rules** The example may use shipped forecast, generate and search results prepared from synthetic inputs. Show which results came from forecasting and which came from running the model. Keep quotas fixed for the search example and describe what the Symbols search changes. Use the same grid for the two evaluation explanations and verified same-game data for the cross-model comparison. Preserve the personal-only model controls and saved-game boundaries.

**Verify** Keep a CI regression check that regenerates or verifies the example against the current engine and supported services. Exercise each scene target on desktop and phone through its test-only preview. Check both rule modes, estimate labels, generated seed detail, the searched variant and the comparison. Assert that the scene mounts without a personal game or account writes.

### Slice 7: Teach replay files, saving and sharing in a temporary sample

- **Status:** in progress
- **Merge:** on green
- **Depends on:** saved-games/5, studio-navigation/3

Picked for a build by the user on 2026-12-15.

**Outcome** Build the replay file and saved-game cards as standalone tour-local scenes. Prepare a completed sample pool and a short-run diagnostic from verified reference data. Use the existing file verification path for a deliberately chosen sample bundle. Illustrate Open game, autosave, Game Settings, and the reader’s Copy run flow with labeled synthetic examples. Leave tour orchestration to slice 8.

**Changes for members** Learn when to use a pool export or a diagnostic file, how to reopen a verified replay, how a personal game saves, and how a reader can copy a shared run.

**Rules** A download requires an explicit member action. Reopening a sample replay keeps it inside the tour session. In personal games, drafts remain private and signed-in readers can view and copy completed runs made public by the owner. The illustrated account actions stay read-only or local and show that Midnight Valley itself clears on return. A guided action must never create, save, copy, publish, or change the visibility of a real game.

**Verify** Add a CI regression check for both artifact types against the current replay verifier and validate saved-game examples against the current response schemas. Use the test-only preview to exercise signed-out, owner and reader presentations with synthetic data. Assert that opening cards issues no persistence calls, changes no browser route and starts no download.

### Slice 8: Join the full Midnight Valley walkthrough

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 5, Slice 6, Slice 7

Picked for a build by the user on 2026-12-15.

**Outcome** Integrate the finished scenes and their tested target contracts into the tour controller from slice 5. Insert the Symbols cards after the fixed-payout inspection and before Checks. Follow Checks with replay files, saved games and sharing. Reuse the fixed-payout sample across scene transitions so that Finish can expose the optimized run with Checks selected. Point visitors to Help and Explore Solar Ridge when they finish.

**Changes for members** One guided visit now follows Midnight Valley from the introductory concepts through fixed payouts, Symbols, checks, replays, saving and sharing.

**Verify** Run the complete journey on desktop and at phone widths down to 320 × 640, with keyboard input and reduced motion. Exercise forward and Back across every section and scene boundary. Check focus, Escape, retry, stale requests, explicit file actions, and Finish. Check Skip and Return from Welcome, a paused personal run and a public reader workspace. Verify the original URL, selected run, playback position, draft, scroll and focus, and confirm that there were no tour-triggered account writes.

### Slice 9: Add a reel-strip version of Midnight Valley

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 8, reel-strips/10

Picked for a build by the user on 2026-12-15.

**Outcome** Extend the example after Symbols using the shipped Reel strips editor and verified sample results. Use one reorder to show how neighboring symbols can change the payout forecast even when symbol counts stay the same. Show how to inspect a seed’s stops, use Optimize strip order, and test and compare a separate variant. Connect it to the shared Checks, replay and saving cards.

**Changes for members** See when reel order matters and how to verify its effect with the same Studio workflow.

**Verify** Add a CI regression check for the example reorder, forecast and optimized variant against the shipped engine. Walk the expanded section on desktop and phone and rerun the complete tour and isolation checks from slice 8. This slice needs the live editor, search, sample inspection and mixed comparison from `reel-strips/10` to verify the guided workflow against Studio.
