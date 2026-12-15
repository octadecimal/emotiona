# Guided tour introduction

**Status:** proposed

Requested Dec 15, 2026. Both slices are proposed for the next build. The build records the pick separately.

[Planning index](../plans.md) · [Help](studio-help.md) · [Guided sample](solar-ridge.md#slice-9-finish-the-isolated-guided-tour) · [Odds exercise](visual-configuration.md#slice-4-add-the-planned-mix-slider-exercise-to-joyride)

**Goal** By the eighth stop, someone who has never studied slot math can tell a friend what a game designer can make with Emotiona, how the search helped and why the result matters.

## Why

The [current tour](../../apps/studio/src/tour/Guide.tsx) introduces a sample, asks for a change to 0.031% and explains two RTP curves before it explains the job. [Help](../../apps/studio/src/help/studio-help.tsx) starts with how often a spin pays and how much. Give the tour that same starting point, then let the visitor see an idea work in the real app.

## Decisions

1. Introduce Emotiona gently in the voice of Help. Show people around the app and explain how genetic algorithms help before getting into advanced topics. Requested Dec 15, 2026.
2. Within the first five to eight steps, a first-time visitor with no background should understand what the app does, what it's for, how it works and why it's exciting. The desired reaction is “wow that's cool”. Requested Dec 15, 2026.

## Slices

Start both together. Slice 1 owns the story, navigation and browser journey. Slice 2 can improve the existing exercise in place against its current props and a validated draft. It works at either position. Prefer integrating 2 first, then run the combined journey on 1. If they land in reverse order, the second to land checks the combined journey. Neither needs new math, endpoints, artwork, a Help rewrite or changes to personal games.

Keep the 13 stops and fixed-payout inputs assumed by `symbol-model/14`. This proposal changes the order in the [original style guide](../solar-ridge/style-guide.md#guided-sample) and moves the exercise from stop 2 in `solar-ridge/9` and `visual-configuration/4` to stop 9. Preserve their other guarantees. Leave those historical and in-flight sections alone.

### Slice 1: Show why the search helps before teaching the controls

- **Status:** proposed
- **Merge:** on green

The owner withdrew this slice on 2026-12-15 so the tour can be replanned after the other features are complete.

**Outcome** One continuous Midnight Valley tour tells a complete story in eight stops, then offers five stops for a closer look (decisions 1 and 2).

**Changes for members** You can watch Emotiona solve a problem for a sample game before touching a slider. See what went missing, try new odds and check the difference. Then explore individual spins or leave with your own work intact.

Use the existing Joyride cards, spotlight and contextual buttons. Keep each stop to one idea in everyday language. Put the explanation in the card so nobody has to decipher the chart or open Help. Use this draft as a guide.

| Stop and spotlight | What the visitor learns | Next action |
| --- | --- | --- |
| 1 · Midnight Valley banner | “Game designers choose how often a slot pays and how much. Emotiona builds a set of spin results to match. Let's explore Midnight Valley, a sample that leaves your work untouched.” | See the plan |
| 2 · Targets, planned payout mix | “We want a collection of 100,000 possible spins. We call it a pool. Imagine we need two spins that pay triple. An extra spin that pays seven times can't take their place.” | Build the pool |
| 3 · Playback, first fill | “Each draw gives us one possible spin. We keep it if we need that payout. By the time the pool filled at draw 208,421, we'd thrown away more spins than we'd kept!” | Try 110,000 draws |
| 4 · Overview, shortfall heading | “After 110,000 draws, we're 5,442 results short. Some payouts came up too rarely. Let's change the odds, the chance of each payout.” | Find better odds |
| 5 · Optimize, search chart | “Without drawing any spins, Emotiona estimates which odds could fill the pool in fewer draws. Each round it mixes promising sets of odds and makes a few random changes. That's a genetic algorithm.” | See what it found |
| 6 · Optimize, estimated draws | “A new set might inherit the odds for 3× from one set and 7× from another. Our best estimate is 100,348 draws. Will it work?” | Test the new odds |
| 7 · Playback, new fill | “The new odds gave us more of the payouts we were missing. This time the pool filled at draw 101,960, within the same 110,000 draws.” | Compare the runs |
| 8 · Compare, observed fill | “Same limit, same plan. We went from 5,442 empty spots to all 100,000 filled. Only 10,000 spins went unused, and the designer can check and replay the exact mix they wanted.” | Explore the details |

The two-spin example is hypothetical. Keep the actual count table intact. At 3 ask “Can we waste fewer spins?” in the title. The 110,000 limit leaves room for just 10,000 discards. At 5 distinguish scoring odds from generating spins. At 6 show the best of 32 rounds, even on a fast Next. At 7 show the measured fill milestone. At 8 pair the two observed results in words on the card, anchored to the active result with the original short run as baseline. Keep both outcomes readable together even when the panels stack. Count leftovers over the full run, which still evaluated every draw after filling early. Avoid claims about guaranteed wins, improved player returns or finding the perfect odds.

**Comprehension check** Pause at 8 before choosing **Explore the details**. Ask someone new, without coaching, “What would you use Emotiona for? How did it find a solution? Why would a designer care about the difference?” Listen for a designer building a particular mix of spin results, repeatedly combining and varying promising odds using estimates, then testing that the same mix could be built with fewer discarded spins. “It makes you win more” or “it just drew more spins” signals a miss. No jargon, exact figures or enthusiastic phrase required. Include this prompt in the preview checklist. It is a human reading check, with no in-app quiz or extra merge gate.

Keep the first eight stops read-only apart from tour controls. **Skip tour** remains available throughout. Carry the same example into the details.

- **9 · Targets.** Revisit the original plan. Offer the optional 100×+ odds exercise and explain that leaving resets the change. Define return to player (RTP) as the average share of credits paid back. Continue to the existing first run even if the visitor never touches the slider.
- **10 · Playback.** Rewind that run to draw 149,259. Explain the two lines using all draws versus kept results. Once the zero-payout quota is full, further zeroes count only toward the first line.
- **11 · Overview.** Compare the two distributions, each with its own total. Explain how the scale makes rare payouts visible.
- **12 · Buckets and replay.** A seed is a number that recreates a result with the same settings. Follow retained seed 50,430 at 150× back to draw 2,140. Keep replay within stop 12. Back from replay returns to the row, then to Overview.
- **13 · Checks.** Switch explicitly to the successful new run. Explain its five checks and how to export and reopen the pool. Finish leaves the sample open with the export reminder and focus on **Return to studio**. Download only on request.

**Ownership and integration** Own [Guide](../../apps/studio/src/tour/Guide.tsx), [Sample](../../apps/studio/src/tour/Sample.tsx), tour navigation tests, [tour.spec.ts](../../apps/studio/e2e/tour.spec.ts) and general tour positioning if needed. Align the old stop table in the style guide when the new order ships. Use one ordered list with stable stop identities for targets, preparation, progress, exercise placement, replay, chart cues and Finish. Avoid a second set of numeric cases or title comparisons.

- Use the existing sample workspace and live controls. On 3 → 4 apply the tighter budget through Targets, wait for that exact plan and generate once. Keep the budget change explicit in the button. Wait for the destination before showing the next card. Retry the failed operation, handle cancellation during preparation and ignore stale completions. Back to 3 shows the original fill. Revisiting 4 reuses the short run.
- Preserve the [three reference requests](../solar-ridge/reference/runs.json) in order, one search and no automatic export. Keep the seed, quotas, target and budget fixed between the two short runs. Reuse completed work on Back, including 8 → 9 → 8. Reopen the initial validated draft at 9. Discard and cancel temporary edits on every exit. Never create a fourth run on 9 → 10.
- **Take the guided tour** on Welcome and **Guided tour** in a workspace always start at 1. Keep the prior workspace mounted, inactive and isolated. Skip, Escape or returning after Finish restores focus, scroll, draft, selected run, playback and search state. Relaunch starts clean. Preserve #95's game creation locators and the saved-game behavior from `saved-games/4`, including both Welcome states, no sample writes or recent entry and existing reload rules.
- #97 and #96 change shared workspace and symbol paths. Use the fixed-run guide interface and sample-scoped targets, without changing those paths. The later of this slice and `symbol-model/14` owns reconciling and running the combined browser tests. If the symbol work lands first, slice 1 updates any order-sensitive assertions it introduced under `apps/studio/e2e/` alongside `tour.spec.ts`. Otherwise the symbol journey follows the merged tour by named actions. Keep `saved-games.spec.ts` focused on isolation. Leave open branches to their owners.

**Verify** First expose the premature exercise and missing reveal in browser tests. Run `corepack pnpm check` and, from `apps/studio`, `node e2e/run.ts tour.spec.ts` on desktop and narrow phone. Include the saved-games tour journey on the merged base.

- Assert the opening order, first-use explanations, absence of the slider before 9 and visible before/after by 8. Check the actual shortfall, source pairing, generation 32, estimate and observed fill against the live UI and reference inputs. Preserve the underlying comparison metrics, including candidate 74.01% → 108.72% and full retained 96.00%. Automated checks establish what people see, not what they understood.
- Exercise Back across both halves, failed planning, generation and search with Retry or Skip, exit while pending, both Escapes with the slider open, relaunch, Finish, deliberate export, replay and return. Keep the original request, cancellation, personal search suspension, scroll and same-name isolation assertions. Adapt tests that assume the slider comes before generation or only one plan has been requested.
- Check keyboard and touch, named and described cards, initial focus and Tab containment, stable Back focus, alert-dialog recovery and focus restoration. At 320 × 640 and larger phone widths keep text and actions reachable, avoid horizontal overflow and maintain spotlight clearance for compact targets. Preserve tour-only pan timings, start chart motion after the card settles and show static milestones with reduced motion.

### Slice 2: Explain what changes in the optional odds exercise

- **Status:** proposed
- **Merge:** on green

The owner withdrew this slice on 2026-12-15 so the exercise can be reconsidered with the revised tour.

**Outcome** A visitor can connect a small change in the chance of a rare payout to the number of draws the pool might need (decision 1).

**Changes for members** The practice slider tells you what the estimate means and why the planned return can stay the same even when the odds change.

Own [PlannedMixExercise](../../apps/studio/src/tour/PlannedMixExercise.tsx), its component tests and only the exercise styles in [motion.css](../../apps/studio/src/tour/motion.css). Keep the existing props, trigger, focus boundary and editing behavior. Explain the readout in place with short, visible labels or a sentence such as “The odds change what we draw. The counts we plan to keep stay the same.” Pair candidate RTP with all draws and retained RTP with kept results. Keep the estimate distinct from a measured run. Use current projections and the existing polite readout. Avoid duplicate announcements, new controls or assumptions about the stop number.

Preserve the names **Try the 100×+ odds** (group), **Tune 100×+ draw odds** (button) and **100×+ draw odds** (slider), the `tune-100-plus-odds` hook and **Auto-balance on**. Keep each formatted value in its own element within `.tour-odds-readout`. Add explanations beside those values so both versions of the journey work without editing slice 1's tests.

**Verify** Add a focused component test using the validated original draft and existing planning fixtures. Check the explanation and accessible names, auto-balance, 0.030% → 0.031%, estimated draws 196,667 → 190,323, candidate RTP 72.92% → 73.07% and planned retained RTP 96.00%. Check undo, discard and late responses. Run `corepack pnpm check` plus the tour journey above with the exercise at its current position. Verify touch and keyboard adjustment, Escape returning focus to the trigger, and reachable actions with the slider open at 320 × 640.
