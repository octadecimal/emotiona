# Emotiona help page

**Status:** proposed

This plan proposes one slice for a short guide inside Emotiona.

[Planning index](../plans.md) · [Studio workflow](solar-ridge.md) · [Release history](release-history.md)

**Goal** A first-time member can explain how Emotiona turns payout targets into a pool and how the genetic algorithm searches for better odds.

## Why

Emotiona shows targets, draws, kept results and optimization scores across different views. A short guide gives members a place to connect those ideas and look up unfamiliar labels while they work.

## Decisions

1. Keep the guide in the app. Write short, friendly sections a 15-year-old can read, with particular attention to genetic algorithms and their role in Studio. Requested on 2026-12-15.
2. Use restrained monochrome icons to break up the section headings. Keep the circled 1, 2 and 3 markers in the genetic algorithm example as the visual reference. The mockup's visual direction was approved on 2026-12-15.
3. Explain how Emotiona works. Center the copy on what the app does and why, leaving click-by-click instructions to the guided sample. Confirmed on 2026-12-15.
4. Use the name **Emotiona** in Help. Add a little more detail where it makes the explanation easier to follow. Confirmed on 2026-12-15.

## Slices

### Slice 1: In-app help for slot math

- **Status:** in progress
- **Merge:** on green

Picked for a build by the user on 2026-12-15.

Mockup: [Emotiona Help](mockups/studio-help/1.html)

**Outcome** Open a short guide from the Studio header and return to the same work after closing it.

**Changes for members** A circled question mark beside the version opens **Help** from the signed-in header.

#### Where Help opens

- Put the circled question mark immediately after the version and before the account actions. Keep it beside the version at phone widths and when the header shows **Development**.
- Reuse the dialog pattern from Changelog. Give the trigger the accessible name **Help** and a touch target of at least 44 × 44 CSS pixels. Use an explicit **Close** button, support Escape, and return keyboard focus to the trigger. Let the guide scroll on small screens while keeping its title and Close button in view.
- Show Help on Welcome, in the workspace and on Account and Accounts. Leave the guided sample's separate header alone. Opening or closing Help keeps the current view, draft and run in place. Block automatic release refresh while Help is open, and let Changelog continue to open separately.
- Keep the explanation as static app content (decisions 3 and 4). Say that it describes fixed-payout runs so members can tell at a glance which workflow it covers when symbol runs arrive.
- Put one small monochrome line icon next to each section heading and keep the dialog title plain (decision 2). Keep the genetic algorithm steps in a semantic ordered list and style their numbers as single-color circles.

#### Draft guide

**How Emotiona builds slot math**

Slot math describes how often a spin pays and how much it pays. In a **fixed-payout** run, Emotiona builds a pool of possible spin results from a list of payout amounts.

**What the targets mean**

- **Return to player (RTP)** is the share of credits played that comes back as payouts. At 96% RTP, that's 96 credits back per 100 played, on average.
- **Hit rate** is how often a spin pays anything, even less than you put in.
- **Volatility** describes how much payouts vary.

Emotiona can turn these targets into quotas for the pool.

**How the pool fills**

- Each draw produces one possible spin result. It starts with a **seed**, a number that lets Emotiona recreate the same result with the same settings.
- The **odds** tell us how likely each payout is. A **quota** sets how many results to keep for that payout.
- For example, if the pool needs two 3× payouts, Emotiona keeps the first two. If only one turns up, even an extra 7× payout can't fill that spot.
- **Candidate RTP** counts every draw. **Retained RTP** counts only the results Emotiona kept. A third 3× payout would count toward candidate RTP, but it wouldn't change retained RTP.

**How the genetic algorithm works**

One rare payout can hold up the whole pool. Emotiona's **genetic algorithm** looks for odds that could fill the same quotas in fewer draws.

It's called genetic because new sets of odds inherit traits from their parents. One might start with the 3× odds from one parent and the 7× odds from another.

1. Emotiona estimates how many draws each set of odds needs to fill every quota. Fewer estimated draws earn a higher **supply efficiency** score.
2. The best set stays. Emotiona mixes odds from the top scorers and makes a few random changes. Later rounds make finer tweaks.
3. Emotiona scores the new sets and repeats the process for 32 rounds, called **generations**.

**Why the test run matters**

Even with better odds, that second 3× payout might arrive too late. A separate run tries the new odds with the same number of draws and shows whether the pool actually filled.

#### Verification

- On Welcome, in the workspace and on Account and Accounts, check that the circled question mark immediately follows the version. Check a release-stamped header and the Development header.
- On desktop and at phone width, open and scroll through Help, reach Close, and verify the keyboard focus returns to the trigger on close. Check keyboard Escape and open Changelog independently.
- Check that the circled numbers and section icons stay legible at phone width and that assistive technology reads the headings and ordered list without redundant icon labels.
- Open Help from a workspace with a draft or run. After closing, confirm the same view, draft and run are still there. Cover the release-refresh guard with the existing release-update test fixtures.
- Check the explanation against a personal fixed-payout run and its experiment. A new reader should be able to explain odds and quotas, candidate and retained RTP, the supply efficiency score, and why an estimated improvement still needs a run to measure what happened.
- Run the repository's fast checks and the affected Studio browser journeys. Verify desktop and phone layouts on the isolated demo before handing off for member testing.
