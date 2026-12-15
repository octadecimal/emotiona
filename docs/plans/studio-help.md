# Studio help page

**Status:** proposed

This plan proposes one slice for a short guide inside Studio.

[Planning index](../plans.md) · [Studio workflow](solar-ridge.md) · [Release history](release-history.md)

**Goal** A first-time member can open Help, explain how Studio makes a payout pool, and understand what Optimize changes before trying it.

## Why

Studio shows targets, draws, kept results and optimization scores across different views. A short guide gives members a place to connect those ideas and look up unfamiliar labels while they work.

## Decisions

1. Keep the guide in the app. Write short, friendly sections a 15-year-old can read, with particular attention to genetic algorithms and their role in Studio. Requested on 2026-12-15.
2. Use restrained monochrome icons to break up the section headings. Keep the circled 1, 2 and 3 markers in the genetic algorithm example as the visual reference. Confirmed on 2026-12-15.

## Slices

### Slice 1: In-app help for slot math

- **Status:** proposed

**Outcome** Open a short guide from the Studio header and return to the same work after closing it.

**Changes for members** A circled question mark beside the version opens **Help** from the signed-in Studio header.

#### Where Help opens

- Put the circled question mark immediately after the version and before the account actions. Keep it beside the version at phone widths and when the header shows **Development**.
- Reuse the dialog pattern from Changelog. Give the trigger the accessible name **Help** and a touch target of at least 44 × 44 CSS pixels. Use an explicit **Close** button, support Escape, and return keyboard focus to the trigger. Let the guide scroll on small screens while keeping its title and Close button in view.
- Show Help on Welcome, in the workspace and on Account and Accounts. Leave the guided sample's separate header alone. Opening or closing Help keeps the current view, draft and run in place. Block automatic release refresh while Help is open, and let Changelog continue to open separately.
- Keep the guide as static Studio content. Say that the steps describe fixed-payout runs so members can tell at a glance which workflow the guide covers when symbol runs arrive.
- Put one small monochrome line icon next to each section heading and keep the dialog title plain (decision 2). Keep the genetic algorithm steps in a semantic ordered list and style their numbers as single-color circles.

#### Draft guide

**How Studio builds slot math**

Slot math describes how often a spin pays and how much it pays. These steps show how Studio builds a pool of possible spin results for a **fixed-payout** run.

**Set your targets**

- **Return to player (RTP)** is how much comes back compared with how much was played. At 96% RTP, that's 96 credits back per 100 played, on average.
- **Hit rate** is how often a spin pays anything, even less than you put in.
- **Volatility** describes how much payouts vary.

**Fill the pool**

- Choose **Generate** to try possible spin results. Each draw uses a **seed**, a number Studio can use to recreate that result. The **candidate budget** sets how many draws to try.
- **Odds** tell you how often a draw lands on a payout. A **quota** tells Studio how many results to keep for that payout. If you need two 3× payouts, Studio keeps the first two and skips any extras.
- Every draw is a **candidate**. Only the results Studio keeps go into the **retained pool**. Your targets describe that pool.

**How the genetic algorithm helps**

A rare payout can leave the pool short. On **Overview**, choose **Start experiment** to try new odds with the same quotas. If your draw budget is smaller than the pool size, increase the budget or shrink the pool first.

1. Estimate how many draws each set of odds needs to fill every quota. Fewer draws earn a higher **supply efficiency** score.
2. Keep the best set. Mix odds from the strongest sets and make random changes to some of them. Later rounds make finer tweaks.
3. Repeat for 32 rounds, called **generations**. Each round builds on the best ideas from the last, a trick borrowed from evolution.

**Test the new odds**

A better estimate can still fall short. Choose **Generate variant**, then open **Compare**. Check which run kept enough results. **Candidate RTP** covers every draw. **Retained RTP** covers the results Studio kept.

#### Verification

- On Welcome, in the workspace and on Account and Accounts, check that the circled question mark immediately follows the version. Check a release-stamped header and the Development header.
- On desktop and at phone width, open and scroll through Help, reach Close, and verify the keyboard focus returns to the trigger on close. Check keyboard Escape and open Changelog independently.
- Check that the circled numbers and section icons stay legible at phone width and that assistive technology reads the headings and ordered list without redundant icon labels.
- Open Help from a workspace with a draft or run. After closing, confirm the same view, draft and run are still there. Cover the release-refresh guard with the existing release-update test fixtures.
- Walk the copy in a personal fixed-payout game from Targets to a short run in Overview, then through **Start experiment**, **Generate variant** and Compare. Check a budget below the pool size, where **Start experiment** is unavailable. A new reader should be able to explain odds and quotas, candidate and retained RTP, the supply efficiency score, and why a trial run follows the estimate.
- Run the repository's fast checks and the affected Studio browser journeys. Verify desktop and phone layouts on the isolated demo before handing off for member testing.
