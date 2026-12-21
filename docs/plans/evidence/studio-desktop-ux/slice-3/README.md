# Inspector sub-tab comparison

Each image pairs Studio with the approved Draft 1 at the same viewport width. The unscaled crops include the tab strip and the start of the active content so the spacing can be compared. Optimize includes the disabled Candidate state and the focused enabled tabs after a run.

| Scene | 1280px | 1440px | 1920px | 390px |
| --- | --- | --- | --- | --- |
| Win rules | [1280×720](comparisons/1280-rules.png) | [1440×900](comparisons/1440-rules.png) | [1920×1080](comparisons/1920-rules.png) | [390×844](comparisons/390-rules.png) |
| Optimize before a candidate | [1280×720](comparisons/1280-opt.png) | [1440×900](comparisons/1440-opt.png) | [1920×1080](comparisons/1920-opt.png) | [390×844](comparisons/390-opt.png) |
| Optimize with a candidate · keyboard focus | [1280×720](comparisons/1280-opt-ready.png) | [1440×900](comparisons/1440-opt-ready.png) | [1920×1080](comparisons/1920-opt-ready.png) | [390×844](comparisons/390-opt-ready.png) |
| Generate | [1280×720](comparisons/1280-gen.png) | [1440×900](comparisons/1440-gen.png) | [1920×1080](comparisons/1920-gen.png) | [390×844](comparisons/390-gen.png) |
| Analyze · Range | [1280×720](comparisons/1280-overview.png) | [1440×900](comparisons/1440-overview.png) | [1920×1080](comparisons/1920-overview.png) | [390×844](comparisons/390-overview.png) |
| Analyze · Sessions | [1280×720](comparisons/1280-sessions.png) | [1440×900](comparisons/1440-sessions.png) | [1920×1080](comparisons/1920-sessions.png) | [390×844](comparisons/390-sessions.png) |
| Analyze · Compare runs | [1280×720](comparisons/1280-compare.png) | [1440×900](comparisons/1440-compare.png) | [1920×1080](comparisons/1920-compare.png) | [390×844](comparisons/390-compare.png) |
| Analyze · Breakdowns | [1280×720](comparisons/1280-breakdown.png) | [1440×900](comparisons/1440-breakdown.png) | [1920×1080](comparisons/1920-breakdown.png) | [390×844](comparisons/390-breakdown.png) |
| Export · Package | [1280×720](comparisons/1280-package.png) | [1440×900](comparisons/1440-package.png) | [1920×1080](comparisons/1920-package.png) | [390×844](comparisons/390-package.png) |
| Export · Round replay | [1280×720](comparisons/1280-replay.png) | [1440×900](comparisons/1440-replay.png) | [1920×1080](comparisons/1920-replay.png) | [390×844](comparisons/390-replay.png) |
| Export · PAR sheet | [1280×720](comparisons/1280-par.png) | [1440×900](comparisons/1440-par.png) | [1920×1080](comparisons/1920-par.png) | [390×844](comparisons/390-par.png) |

## Differences

- Studio keeps Candidate disabled before an optimization result exists. Draft 1 shows a completed run. The after-run pairs show both enabled selections and keyboard focus.
- Studio and Draft 1 both measure 28px from the hairline to the panel. The phone controls use a 44px minimum height. Raster image edges can round by a pixel.
- Studio uses live fixture data and its existing panel content. Draft 1 uses illustrative values and shell context.

- The 390px Optimize candidate capture includes the full candidate tab, Apply action, and Champion A summary. Studio and Draft 1 use different sample counts.
