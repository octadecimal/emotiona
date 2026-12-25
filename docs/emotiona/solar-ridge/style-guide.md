# Emotiona Studio · Visual and interaction guide

[Design packet](README.md) · [Product rules](product.md) · [Solar Ridge plan](../../plans/solar-ridge.md)

**Design intent.** Start with the result, let the viewer see what changed, then let them follow a single seed all the way back to its draw. Reserve the landscape for establishing the game’s identity. Give most of the screen to the numbers.

The images capture the reviewed browser study. Use them for composition, density, chart treatment and motion cues. Follow the product rules for first visit, labels and game ownership.

## Overview

![Solar Ridge with its landscape banner, four metrics, paired distribution bars and contribution ring](reference/overview.png)

Keep the app navigation visually separate from the scrolling page. The banner, metrics and charts travel together. Use layered mountain silhouettes, a pale sun and dark fades behind the text and action. Keep the **Example** label visible in both the Solar Ridge banner and run picker. Place **New game** in the header. Give each view one primary action. On Optimize that action belongs to the search or variant, without a competing rerun.

### Color and type

| Role | Reference values | Use |
|---|---|---|
| Canvas · card · input | `#0B0F16` · `#131923` · `#0C111A` | Separate surfaces with a quiet border |
| Hover · border | `#1E2735` · `#252D39` | Add a stronger visible ring for keyboard focus |
| Primary · secondary · muted | `#F1F5FC` · `#BCC7D8` · `#98A6BC` | Values, labels and supporting detail |
| Action · ink | `#68E5CA` · `#092622` | Primary buttons |
| Candidates · retained | `#A18AFF` · `#60E4C7` | Preserve these meanings across charts and summaries |
| Target or shortfall · discard | `#FFBC78` · `#C69463` | Dashed target, labeled warning or discarded draw |
| Contribution accents | `#5EBEF2` · `#6789FD` · `#ED91CE` · `#FFBD7D` | Distinguish payout groups in the ring |

Use Inter with tabular numerals. Set the game title at 33 px, weight 660 and −0.052 em tracking. Use 17 px at 660 for panel headings, 14 px body with 1.45 line height and 12 px captions. Right-align comparable values. Format counts with thousands separators, payout and volatility with ×, rates with %, and rate differences in percentage points (pp). Label **Volatility (σ)** on first use. Preserve precision for rare shares such as 0.028%.

### Layout

- **Desktop.** Center the page at 93% width up to 1,420 px. Leave 25 px above the landscape, at least 120 px tall. Use 18 px gaps, 23 px card insets, 15 px corners and 1 px outlines. Put four metrics above a wide distribution and narrower contribution ring.
- **Below 930 px.** Stack the setup and search columns. At 800 px give navigation its own row. Keep the active tab in view.
- **At 640 px and below.** Use 14 px side margins, 12 px gaps, 16 px insets and 12 px corners. At 375 px reduce margins to 10 px and insets to 12 px. Stack charts, wrap actions and confine any table overflow to its own region. Keep seed lookup, quota deficits and the next action reachable.

### Reading a chart

Pair violet candidates with mint retained outcomes. Start on **Share** with a labeled log scale so rare buckets stay visible. Offer linear scale for the 0× difference and **Count** for volumes. Leave zero empty. A selected bucket shows both counts, each share of its own population and the fraction retained from that bucket. Give bars a keyboard and touch equivalent through labeled rows.

The contribution ring measures retained RTP in percentage points. Group 20× and above for space and preserve individual values in the detail. Label Overview convergence with its sampling order. Retained outcomes are shuffled. Playback follows draw order. Use line style, legends, text and icons alongside color. Provide a readable data equivalent for each chart.

## Playback

![Playback with the retention trace, draw cursor, fill meters and milestone controls](reference/playback.png)

Generate starts playback. Keep **Skip to end** visible. Explain why the lines coincide early, mark the first quota fill, then call out the gap as selection lifts retained RTP. A short streak on the bucket meter marks each fill. Reveal the outcome at the last fill and accelerate the remaining discards. For a shortage, end at the budget with the missing count and a recovery action. Scrubbing back restores exactly what was known then.

## Guided sample

![Midnight Valley’s guided search step with the highlighted area and Joyride controls](reference/tour.png)

Use React Joyride with one idea per card, the view name, progress out of 13, **Back**, **Skip tour** and a contextual next action. Let someone new follow the first eight stops using only the cards and tour controls. Introduce the designer’s problem before explaining the charts.

| Stops | Viewer experience |
|---|---|
| 1–3 | Meet Midnight Valley, plan a pool of 100,000 spin results and see why filling it took 208,421 draws. |
| 4 | Try 110,000 draws. Connect the 46 missing triple payouts to the 5,442 empty spots. |
| 5–6 | Show how the genetic algorithm mixes and varies promising odds. After 32 rounds, the best estimate is 100,348 draws. |
| 7–8 | Test the new odds. The pool filled at draw 101,960. Compare both 110,000-draw runs and explain why the percentage for all draws rose even though the planned payouts stayed the same. |
| 9–11 | Return to the original plan for an optional odds adjustment. Rewind to draw 149,259 to explain Raw and Kept, then compare their distributions. |
| 12–13 | Follow seed 50,430 back to draw 2,140 within stop 12. Switch to the new pool for Checks. Export only on request. |

Use a 16 px corner, `#405766` outline, `#1B2C3A` to `#15202D` fill and a 68% dark scrim. Limit the tooltip to 364 px or viewport width minus 32 px. Leave 18 px between the card and a compact spotlight. Prefer side placement on wide screens and bottom placement on phones. For tall charts, keep the highlighted evidence and actions in reach. Start chart motion once the tooltip is ready.

During guidance the sample header scrolls away and the run picker and view rail stay hidden. **Finish** keeps Checks in view below the sample’s own sticky navigation, focuses **Return to studio** and leaves the export reminder visible. On phones, scroll the views horizontally while the picker stays in place. **Skip tour**, Escape and **Return to studio** restore the entry surface, scroll and focus. With the odds slider open, the first Escape closes it.

### Motion defaults

Manual tab changes are immediate. During the tour, pan horizontally in tab order without zoom. Travel takes 510 ms for a nearby view and 620 ms for a longer jump, or 420 and 490 ms on phones. Use an outgoing snapshot, skip intermediate screens and leave only the destination mounted. The landscape moves with the page and scrolls vertically. Let Joyride handle the 360 ms scroll. Reuse the screen for consecutive stops on one view.

Keep the quiet twinkle and occasional meteor on Welcome. With reduced motion, use instant navigation and scrolling, static charts and explicit milestone labels. If transitions are unsupported, switch directly. Motion never gates a control or changes the run.
