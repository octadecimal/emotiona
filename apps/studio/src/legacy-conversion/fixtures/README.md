# Legacy conversion fixtures

These synthetic bundle and replay pairs were recorded from the original v1, v2 and v3 export and replay services. Each uses seed 2, a 12-draw budget and a four-outcome pool. The conversion assertions are calculated from the inputs independently of those recorded replies.

- **Fixed Payouts v1** assigns two pool entries to 0× and two to 0.5×. These legacy counts correspond to a 25% return and 50% hit target. The fixed payout schedule becomes total-wager target amounts.
- **Symbols v2** uses weights 3 and 7 and three bidirectional paths. A 275-hundredth award divided across the three path stakes is 11/12 of the total wager. A 300-hundredth award is exactly 1×. The original rule and weights appear in the copy, along with a report that the v1 Lines evaluator cannot run it.
- **Reel Strips v3** uses unequal cyclic strips, including three-stop reels, and two paths paying from the left. The top stop on reel one is a Lemon. The original 275- and 300-hundredth awards become 1,375,000 and 1,500,000 total-wager millionths.

The browser integration check resubmits the bundles to the original authenticated replay routes. The unit tests use the recorded replies as transport fixtures and check the draft contents, preserved bytes, and rejection of historical evidence at the new contract boundary.
