# Try a symbol experiment in Studio

Can a better forecast still leave a pool short? In this experiment, you’ll
change one line and one award, trace two wins to different symbols, then
try to fill the same pool with different weights. Use a new personal game
so you can follow the run numbers from the start.

## Set up two lines

1. Choose **Create your game** (or **New game**), give it a name and
   choose **Private**. In **Targets**, set
   **Generation model** to **Symbols** and open **Configure symbols**.
   Keep the six starter symbols at weight 10. Each has a one-in-six chance
   of appearing in each cell.
2. In **Lines**, open **Grid geometry**, set **Columns** to 3 and **Rows**
   to 2, then choose **Resize**. Pick **Straight · 2 lines** and confirm
   **Replace lines**. Keep **Direction** on **Both**.
3. Select line 1 and choose the bottom cell in the first column. With a
   keyboard, focus the top cell and press **Arrow Down**. Reading
   left to right, line 1 should use rows **2 · 1 · 1** and line 2 should
   use **2 · 2 · 2**. Row 1 is the top row.
4. For each symbol, remove the five-match and four-match tiers. Only three
   cells fit on a line now. Set Cherry’s three-match award to **24×** and
   leave the other five at **20×**.
5. In **Forecast and plan**, use seed **48291**, pool size **20**, draw
   budget **100**, target RTP **330%**, target hits **30%**, **Low**
   volatility and fitted counts. Choose **Review**.

There’s one stake on each line. A single 20× award returns 10× on the two
stakes together. A single Cherry win returns 12×. A full line pays once
even with both directions enabled.

## Find the shortfall

The plan calls for 14 losses, three 10× returns and three 12× returns.
That’s 66 units of return across 20 results, which explains the 330% target.
The forecast estimates **334 draws** to fill the pool. Keep the smaller
budget deliberately. Choose **Apply**, then **Generate**.

In **Overview**, look for **17 retained seeds** and **3 seeds short across
1 bucket**. Open **Checks** and expand **Exact return counts** if needed.
All three 12× results are missing. The 100 draws produced
five 10× results, but only three fit their quota. Neither extra 10× win
can fill a 12× spot.

## Change the retained order

In **Buckets**, use **Find seed** to inspect and select these two draws.

| Seed | Winning line | Award | Return | Original decision |
| ---: | --- | ---: | ---: | --- |
| 48,297 | Line 2, three Lemons | 20× | 10× | Retained |
| 48,374 | Line 1, three Stars | 20× | 10× | Discarded |

Choose **Swap seeds**. The Star win takes the Lemon win’s place in the
shuffled pool because their exact returns match. The run is now **Edited**.
Playback still shows the original draws and the pool is still three short.

## Test a different weight

1. In **Overview**, choose **Start experiment**, then **Use original run
   for search**. Search uses the original inputs and keeps the quotas fixed.
   The edited run remains available.
2. In **Select step**, choose **Trial 2** with Cherry at 11. The estimate
   falls to **265 draws**. Choose **Generate separate variant**.
3. Open **Compare** with the edited run as the baseline. Both runs retained
   17 seeds and missed the same three 12× results. They share **16 of 17**
   retained IDs because the variant starts without the swap. The better
   estimate still exceeds the 100 draws you allowed.
4. Return to the edited run. In **Checks**, choose **Export diagnostic JSON**.
   Use **Open replay** to open that file in the same game and choose
   **Add replay**. Inspect seed 48374 in **Buckets**. The replay should
   retain it and show the swap. To reverse the edit, select the original
   edited run again and choose **Undo last swap** in **Buckets**.
   Seed 48297 should be back in the pool.

To try a read-only replay, open a run in another game and pause **Playback**.
Go to **Checks** and use **Open replay** to open the exported file.
Choose **Return**, then **Playback**. You should be back on the same draw
in the other game.

## Try the other forecasts

Start from a fresh Symbols draft for these comparisons. Keep all six starter
weights and the starter awards for the selected mode.

| Configuration | What to look for |
| --- | --- |
| Lines, 5×3, Classic 25 | Estimated odds from 100,000 whole grids |
| Lines, 3×2, two lines as above | Exact odds after removing the tiers that no longer fit |
| Any Pays, 5×3 | Exact odds from counting each symbol anywhere on the grid |
| Any Pays, 6×5 | Estimated odds and a warning that every grid pays |

In Any Pays each symbol starts paying at five matches. Six symbols can
fill at most 24 cells without a win, so a 30-cell grid can’t supply losses.
Use **Cancel** to leave that experiment without applying it.

An **exact** forecast accounts for every possible outcome. An **estimated**
forecast can miss a rare return. Expected candidate RTP is calculated exactly
in both cases. The actual numbers in **Overview** come from the draws and
the seeds kept in that run.

For the inputs and expected results together, see the
[study values](../../apps/studio/e2e/symbol-workflow-study.ts) and the
[desktop and phone walkthrough](../../apps/studio/e2e/symbol-workflow.spec.ts).
The 13-stop guided tour uses a separate [fixed-payout
example](../solar-ridge/reference/runs.json). You can leave the tour with
**Escape** and come back to your paused run.
