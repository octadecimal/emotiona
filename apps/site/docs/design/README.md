# Landing page design reference

`landing-mockup.html` is revision 2 of the design, approved on 2026-12-24. It is
the reference for the page in `site/`, so keep it unchanged.

It is a self-contained mockup: open it in a browser to view it. Its form only
confirms on screen and sends nothing.

`corepack pnpm exec nx run site:compare` checks the built page against it.

## What changed in revision 2

Revision 2 adds Mechanaria, the game engine in development:

- The opening sentence names it, and its mark waits, dimmed, one stop above the
  Slotbench tile on the middle reel. The caption says "The engine is next up."
- It has a third card, marked "In development" and with no link, in place of the
  dashed "Next on the bench" line. The cards sit three across from 960 pixels.
  From 640 to 959 pixels it fills the row below the other two, and under that
  all three stack.
- The section's kicker, heading and sentence cover two studios and one engine.
- From 960 pixels the cards are taller and the Emotiona card's artwork shorter,
  so the artwork clears the text.
- Step 4 names it and has a violet dashed border.

It also raises the contrast of faint text to meet WCAG AA. Both values are in
`site/styles.css`:

| Where | Revision 1 | Revision 2 |
| --- | --- | --- |
| `--faint` in `.sb` | `rgba(255,244,230,.42)` | `rgba(255,244,230,.55)` |
| `.paper .kicker` | `rgba(23,23,28,.5)` | `rgba(23,23,28,.64)` |

## Wording changed since revision 2

The page calls Slotbench "an AI-native software suite" and its products
"applications" or "software", where the mockup says "a family of AI-native
studios". This covers the page descriptions, the opening sentence, the menu link,
the cards' heading and the Emotiona card. The design is otherwise the same,
but on phones the opening sentence runs one line longer.

The "How it fits" heading ends "a game people love to play" instead of "a game on
the floor", which suggested land-based casinos only. The sentence under it now
opens with "Fine-tuned math, striking visuals and smooth mechanics."

The comparison fails on these differences until the mockup is revised to match.
