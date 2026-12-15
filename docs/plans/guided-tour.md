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

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** One continuous Midnight Valley tour tells a complete story in eight stops, then offers five stops for a closer look (decisions 1–3).

**Changes for members** You can watch Emotiona solve a problem for a sample game before touching a slider. See what went missing, try new odds and check the difference. Then explore individual spins or leave with your own work intact.

Use the existing Joyride cards, spotlight and contextual buttons. Keep each stop to one idea in everyday language. Put the explanation in the card so nobody has to decipher the chart or open Help. Use this draft as a guide.

| Stop and spotlight | What the visitor learns | Next action |
| --- | --- | --- |
| 1 · Midnight Valley banner | “How often should a slot machine pay, and how much? Emotiona helps game designers build a set of spin results to match. Let's explore a sample. Your work stays safe.” | See the plan |
| 2 · Targets, planned payout mix | “Our sample needs a pool of 100,000 spin results with set counts for each payout. Imagine we need two that pay triple. An extra 7× payout can't replace a missing 3×.” | Build the pool |
| 3 · Playback, first fill | “Each draw gives us one possible spin. We keep it if we still need that payout. By the time the pool filled at draw 208,421, we'd thrown away more spins than we'd kept!” | Try 110,000 draws |
| 4 · Overview, shortfall | “We're missing 5,442 results, including 46 that pay triple. What if we keep the plan and change the odds, the chance of drawing each payout?” | Find better odds |
| 5 · Optimize, search chart | “Without drawing any spins, Emotiona estimates which odds could fill the pool in fewer draws. Each round it mixes promising sets of odds and makes a few random changes. That's a genetic algorithm.” | See what it found |
| 6 · Optimize, estimated draws | “A new set might inherit the 3× odds from one set and the 7× odds from another. The best estimate is 100,348 draws. We still need to test it.” | Test the new odds |
| 7 · Playback, new fill | “The new odds gave us more of the missing payouts. This time the pool filled at draw 101,960, inside the same 110,000 draws.” | Compare the runs |
| 8 · Compare, observed fill | “With the same 110,000 draws, we went from 5,442 empty spots to a full pool. The designer can replay the exact mix they planned. That 108.72% counts every draw, even discarded spins. The planned payouts stayed the same.” | Explore the details |

The two-spin example is hypothetical. At 3 ask “Can we waste fewer spins?” in the title. At 4 connect the example to the actual 2–5× row. In this sample that range pays 3×. The plan calls for 4,200 and the run kept 4,154. The missing 46 are part of the total. At 5 make clear the search scores estimates without generating a pool per proposal. At 6 show the best of 32 rounds even on a fast Next. At 7 show the measured fill milestone.

At 8 use the title “Draws to fill the pool fell from 208,421 to 101,960”. This recalls the two completed pools at 3 and 7. Both runs continued to their limits after filling. Keep the live [Compare](../../apps/studio/src/compare/compare.tsx) view on the two 110,000-draw runs, with the original short run as baseline and the active observed fill in the spotlight. Say both outcomes together even when the panels stack. Leave the Candidate RTP change tile in place and explain the rise from 74.01% to 108.72% in plain language in the card. Keep the acronym for 9. Avoid promises about wins, improved player returns or perfect odds.

**Comprehension check** Pause at 8 before choosing **Explore the details**, with the higher percentage in view on desktop. Ask someone new, without coaching, “What would you use Emotiona for? How did it find a solution? Why would a designer care about the difference? What changed for the player?” Listen for a designer building a particular mix of spin results, repeatedly combining and varying promising odds using estimates, then testing that the same planned payouts could be collected in about half as many draws. “It makes you win more” or “it just drew more spins” signals a miss. No jargon, exact figures or enthusiastic phrase required. Include this prompt in the preview checklist. It is a human reading check, with no in-app quiz or extra merge gate.

Keep the first eight stops read-only apart from tour controls. **Skip tour** remains available throughout. Carry the same example into the details.

- **9 · Targets.** “Let's go back to our original plan. Return to player (RTP) is the average share of credits paid back. Try 0.031% if you like. Leaving resets your change.” Keep the 100×+ odds exercise optional. **Rewind the first run** works without touching the slider.
- **10 · Playback.** At draw 149,259 explain Raw (candidate RTP, all draws) versus Kept (retained RTP, kept results). Once there are enough zero payouts, further zeroes count only toward Raw.
- **11 · Overview.** Compare the two distributions, each with its own total. Explain how the scale makes rare payouts visible.
- **12 · Buckets and replay.** A seed is a number that recreates a result with the same settings. Follow retained seed 50,430 at 150× back to draw 2,140. Keep replay within stop 12. Back from replay returns to the row, then to Overview.
- **13 · Checks.** Use **Check the new pool** to switch explicitly to the successful variant. “All five checks passed. After Finish, use Run to revisit a result or export this pool and reopen it to check it again.” Finish leaves the sample open. Download only on request.

**Entry and return** Keep the distinction between the real workspace and the sample in [Studio](../../apps/studio/src/studio.tsx).

- **Take the guided tour** on Welcome and the **Guided tour** star beside Help in the [workspace header](../../apps/studio/src/workspace-header.tsx) start a fresh sample at 1. Keep Welcome's **Open game** and the temporary **Explore Solar Ridge** example separate. Never send someone to a Recent games list.
- Guide only the active Midnight Valley sample. Its header scrolls with the page. There is no run picker or view rail during guidance. Name each view in its card. Never spotlight a hidden workspace, the logo, owner settings or a model switch. This is a fixed-payout example. Symbols changes weights and has a different search.
- Finish reveals just the sample's own sticky Run picker and view rail with Checks selected. Keep the export and lifetime reminder, focus **Return to studio** and reveal Checks below the measured header. On phones the view names scroll horizontally while the picker stays put.
- Skip, Escape and **Return to studio** restore the entry surface, trigger focus and scroll. Keep the underlying workspace mounted and inactive. Preserve its URL, model, drafts, selected run, edits, paused draw, running search and owner warnings. No sample writes to game history, audience changes or promotion of temporary imports. Reload clears the sample and follows the existing Welcome or saved-game restore path. From Solar Ridge over a saved game, return to the example first. Its **Return to game** remains a separate action.

**Ownership and integration** Own [Guide](../../apps/studio/src/tour/Guide.tsx), [Sample](../../apps/studio/src/tour/Sample.tsx), [placement](../../apps/studio/src/tour/position.ts), general tour styles, tour navigation tests and [tour.spec.ts](../../apps/studio/e2e/tour.spec.ts). Align the [style guide](../solar-ridge/style-guide.md#guided-sample) when the new order ships. Use one ordered list with stable stop identities for targets, preparation, progress, exercise placement, replay, chart cues and Finish. Avoid a second set of numeric cases or title comparisons.

- Use the existing sample workspace and live controls. On 3 → 4 apply the tighter budget through Targets, wait for that exact plan and generate once. Keep the budget change explicit in the button. Wait for the destination before showing the next card. Retry the failed operation, handle cancellation during preparation and ignore stale completions. Back to 3 shows the original fill. Revisiting 4 reuses the short run.
- Preserve the [three reference requests](../solar-ridge/reference/runs.json) in order, one search and no automatic export. Keep the seed, quotas, target and budget fixed between the two short runs. Reuse completed work on Back, including 8 → 9 → 8. Reopen the initial validated draft at 9. Discard and cancel temporary edits on every exit. Never create a fourth run on 9 → 10.
- Keep the current sample navigation context and scoped target lookup. Use the measured obstruction once, including after resize. Keep compact targets clear of the card by 18 px. On small screens with tall charts, prioritize the highlighted evidence and reachable actions.

**Verify** First expose the premature exercise and missing reveal in browser tests. Run `corepack pnpm check` at the root and `node e2e/run.ts tour.spec.ts` from `apps/studio` on desktop and narrow phone. Include the temporary-context journey in [saved games](../../apps/studio/e2e/saved-games.spec.ts) and the paused edited run in [Symbols](../../apps/studio/e2e/symbol-workflow.spec.ts).

- Assert opening order, first-use explanations, no exercise before 9 and both outcomes visible by 8. Check the live deficit of 46 in the 2–5× range, 5,442 total, source pairing, generation 32, estimate and measured fill against the reference runs. At 8 assert the card pairs the two observed fill milestones (208,421 → 101,960), compares shortfall to full at the same limit and explains that the percentage includes discarded draws while the planned payouts stayed fixed. Keep the underlying candidate 74.01% → 108.72% and full retained 96.00% checks.
- Test both launchers, including a mixed history with a paused edited Symbols run. Check the static header and absent dock during guidance, then one sticky sample dock, selected Checks visible after resize, explicit export and replay. Verify return to the same view, saved URL and owner controls without a sample write. Preserve reader restrictions, Help → Solar Ridge → Return to game and the separate example return path.
- Exercise Back across both halves, failed planning, generation and search with Retry or Skip, exit while pending, both Escapes with the slider open, relaunch, Finish, deliberate export, replay and return. Keep the original request, cancellation, personal search suspension, scroll and same-name isolation assertions. Adapt tests that assume the slider comes before generation or only one plan has been requested.
- Check keyboard and touch, named and described cards, initial focus and Tab containment, stable Back focus, alert-dialog recovery and focus restoration. At 320 × 640 and larger phone widths keep text and actions reachable, avoid horizontal overflow and maintain spotlight clearance for compact targets. Preserve tour-only pan timings, start chart motion after the card settles and show static milestones with reduced motion.

### Slice 4: Explain the optional odds experiment

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

**Outcome** A visitor can connect a small change in the chance of a rare payout to the number of draws the pool might need (decisions 1 and 3). Work against the current component and validated draft, independently of the order of the tour.

**Changes for members** The practice slider tells you what the estimate means and why the planned return can stay the same even when the odds change.

Own [PlannedMixExercise](../../apps/studio/src/tour/PlannedMixExercise.tsx), its component tests and only the exercise styles in [motion.css](../../apps/studio/src/tour/motion.css). Keep the existing props, trigger, focus boundary and editing behavior. Explain the readout in place with short, visible labels or a sentence such as “The odds change what we draw. The counts we plan to keep stay the same.” Pair candidate RTP with all draws and retained RTP with kept results. Keep the estimate distinct from a measured run. Use current projections and the existing polite readout. Avoid duplicate announcements, new controls or assumptions about the stop number.

Preserve the names **Try the 100×+ odds** (group), **Tune 100×+ draw odds** (button) and **100×+ draw odds** (slider), the `tune-100-plus-odds` hook and **Auto-balance on**. Keep each formatted value in its own element within `.tour-odds-readout`. Put the static explanation outside the live region so adjusting the slider announces the changed values without rereading the lesson. Keep both versions of the journey working without editing slice 3's tests.

**Verify** Add a focused component test using the validated original draft and existing planning fixtures. Check the explanation and accessible names, auto-balance, 0.030% → 0.031%, estimated draws 196,667 → 190,323, candidate RTP 72.92% → 73.07% and planned retained RTP 96.00%. Check undo, discard and late responses. Run `corepack pnpm check` plus the tour journey above with the exercise at its current position. Verify touch and keyboard adjustment, Escape returning focus to the trigger, and reachable actions with the slider open at 320 × 640.
