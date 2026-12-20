# Slice 2 comparison gallery

[Approved Draft 1](approved-draft-1.html) is the byte-identical review copy. The Studio captures use the isolated local preview with demo data. The multiline capture uses the shared control with the approved example labels in a browser fixture.

## Differences visible in the captures

- On phones, each segment has a 44px target in Studio. The mockup puts 38px buttons inside a 44px well. The 6px difference preserves the existing touch-target requirement and needs owner confirmation against Draft 1.
- Features uses Studio’s wired flow canvas, custom form, Rules cards and Test replay. The illustration uses simplified diagram paths, tokens, sample results and custom-value rows. The phone Inspector’s placement, scrollable content and backdrop come from the shell. Both versions keep the linked panel elements present and hide inactive panels. The mockup renders illustrative content inside every panel. Studio renders each panel's content when active, preserving the previous behavior that switching away from Test clears the local test result and cancels an in-flight request. Persisting the real Test content would change both behaviors.
- Paylines uses Studio’s real SVG symbol art, coverage counts, status chips and line table controls. The illustration uses its sample grid and line data. The collapsed pair retains each shell’s existing rail controls and placement.
- Theme uses editable token rows, existing preset cards, logo tools and the live cabinet. The illustration uses sample color values, miniature swatches and a simplified cabinet. The phone capture scrolls to the three requested controls.
- Targets uses the live Quick start allocation and exact payout inspector. The illustration uses sample range data and a simplified slider and lock layout.
- Reels uses the real reel bank and Inspector. The mockup uses illustrative stops and a static rail. The control remains in the shell action row on desktop and the inline reel header on phone. The mockup hides this reference control at 390px.
- Preferences uses the production dialog and phone sheet, with the close icon, sound switches, help text and its standard scrolling. The mockup uses a shortened sound section, Done and a Round replay backdrop. The captures include the same Motion selection.
- The multiline pair compares the raised option and mint edge with the same long secondary label and disabled Deep option. Focus is outside the choice groups in both frames. The capture fixture supplies the example’s two-column card layout. The budget and tuning slices own production card layout and content.
- Studio retains the existing header, utility tabs, sidebar, phone navigation, sheet scrim, controls outside the choice groups and live status labels. Draft 1 simulates them for context.

## Locked Targets

Locking the exact payout retains Chance as checked and keeps its raised surface and mint edge. Both radios are disabled and leave the tab order. Unlocking restores both choices. Draft 1 illustrates the unlocked range; these Studio captures show the locked exact payout at [1440 × 900](mix-1440-locked-studio.jpg) and [390 × 844](mix-390-locked-studio.jpg).

From the repository root with the isolated Vite preview running, use `node docs/plans/evidence/studio-desktop-ux/slice-2/capture.mjs` to recreate the multiline comparisons. Set `STUDIO_EVIDENCE_PASSWORD` to the demo account password to also exercise and capture the locked Targets state. The script defaults to the preview on port 5182 and accepts a different URL through `STUDIO_EVIDENCE_URL`.

## 1280 × 720

| State | Studio | Approved Draft 1 |
| --- | --- | --- |
| Features · Default | [Studio](features-1280-default-studio.jpg) | [Approved](features-1280-default-approved.jpg) |
| Features · Rules tab | [Studio](features-1280-rules-studio.jpg) | [Approved](features-1280-rules-approved.jpg) |
| Features · Test tab | [Studio](features-1280-test-studio.jpg) | [Approved](features-1280-test-approved.jpg) |
| Paylines · Expanded rail | [Studio](lines-1280-wide-studio.jpg) | [Approved](lines-1280-wide-approved.jpg) |
| Paylines · Collapsed rail | [Studio](lines-1280-collapsed-studio.jpg) | [Approved](lines-1280-collapsed-approved.jpg) |
| Theme · Default | [Studio](theme-1280-default-studio.jpg) | [Approved](theme-1280-default-approved.jpg) |
| Targets · Default | [Studio](mix-1280-default-studio.jpg) | [Approved](mix-1280-default-approved.jpg) |
| Reels · Default | [Studio](reel-1280-default-studio.jpg) | [Approved](reel-1280-default-approved.jpg) |
| Preferences · Default | [Studio](prefs-1280-default-studio.jpg) | [Approved](prefs-1280-default-approved.jpg) |
| Multiline fixture · Default | [Studio](cards-1280-default-studio.jpg) | [Approved](cards-1280-default-approved.jpg) |

## 1440 × 900

| State | Studio | Approved Draft 1 |
| --- | --- | --- |
| Features · Default | [Studio](features-1440-default-studio.jpg) | [Approved](features-1440-default-approved.jpg) |
| Features · Rules tab | [Studio](features-1440-rules-studio.jpg) | [Approved](features-1440-rules-approved.jpg) |
| Features · Test tab | [Studio](features-1440-test-studio.jpg) | [Approved](features-1440-test-approved.jpg) |
| Paylines · Expanded rail | [Studio](lines-1440-wide-studio.jpg) | [Approved](lines-1440-wide-approved.jpg) |
| Paylines · Collapsed rail | [Studio](lines-1440-collapsed-studio.jpg) | [Approved](lines-1440-collapsed-approved.jpg) |
| Theme · Default | [Studio](theme-1440-default-studio.jpg) | [Approved](theme-1440-default-approved.jpg) |
| Targets · Default | [Studio](mix-1440-default-studio.jpg) | [Approved](mix-1440-default-approved.jpg) |
| Reels · Default | [Studio](reel-1440-default-studio.jpg) | [Approved](reel-1440-default-approved.jpg) |
| Preferences · Default | [Studio](prefs-1440-default-studio.jpg) | [Approved](prefs-1440-default-approved.jpg) |
| Multiline fixture · Default | [Studio](cards-1440-default-studio.jpg) | [Approved](cards-1440-default-approved.jpg) |

## 1920 × 1080

| State | Studio | Approved Draft 1 |
| --- | --- | --- |
| Features · Default | [Studio](features-1920-default-studio.jpg) | [Approved](features-1920-default-approved.jpg) |
| Features · Rules tab | [Studio](features-1920-rules-studio.jpg) | [Approved](features-1920-rules-approved.jpg) |
| Features · Test tab | [Studio](features-1920-test-studio.jpg) | [Approved](features-1920-test-approved.jpg) |
| Paylines · Expanded rail | [Studio](lines-1920-wide-studio.jpg) | [Approved](lines-1920-wide-approved.jpg) |
| Paylines · Collapsed rail | [Studio](lines-1920-collapsed-studio.jpg) | [Approved](lines-1920-collapsed-approved.jpg) |
| Theme · Default | [Studio](theme-1920-default-studio.jpg) | [Approved](theme-1920-default-approved.jpg) |
| Targets · Default | [Studio](mix-1920-default-studio.jpg) | [Approved](mix-1920-default-approved.jpg) |
| Reels · Default | [Studio](reel-1920-default-studio.jpg) | [Approved](reel-1920-default-approved.jpg) |
| Preferences · Default | [Studio](prefs-1920-default-studio.jpg) | [Approved](prefs-1920-default-approved.jpg) |
| Multiline fixture · Default | [Studio](cards-1920-default-studio.jpg) | [Approved](cards-1920-default-approved.jpg) |

## 390 × 844

| State | Studio | Approved Draft 1 |
| --- | --- | --- |
| Features · Default | [Studio](features-390-default-studio.jpg) | [Approved](features-390-default-approved.jpg) |
| Paylines · Default | [Studio](lines-390-default-studio.jpg) | [Approved](lines-390-default-approved.jpg) |
| Theme · Default | [Studio](theme-390-default-studio.jpg) | [Approved](theme-390-default-approved.jpg) |
| Targets · Default | [Studio](mix-390-default-studio.jpg) | [Approved](mix-390-default-approved.jpg) |
| Reels · Default | [Studio](reel-390-default-studio.jpg) | [Approved](reel-390-default-approved.jpg) |
| Preferences · Default | [Studio](prefs-390-default-studio.jpg) | [Approved](prefs-390-default-approved.jpg) |
| Multiline fixture · Default | [Studio](cards-390-default-studio.jpg) | [Approved](cards-390-default-approved.jpg) |
