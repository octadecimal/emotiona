# Shared interface library instructions

The [root instructions](../../../AGENTS.md) apply here too. `@slotbench/ui`
holds the interface parts that Slotbench's products share. It looks like
Emotiona does. The [plan](../../../docs/plans/slotbench-shared-ui.md) says why.

`corepack pnpm exec nx run shared-ui:dev` opens Storybook on port 6006. The
`format`, `lint`, `typecheck`, `test` and `build` targets check the library.

## Add a part

1. Give it a folder, `src/<part>/`, with `<part>.tsx`, `<part>.css`,
   `<part>.stories.tsx`, `<part>.test.tsx` and `index.ts`. Products import it
   as `@slotbench/ui/<part>`, which needs no other edit.
2. Add its CSS to `src/styles.css`, in the order the rules must win.
3. Let it take what its HTML element takes, with attributes and refs passing
   through. When another element can look like it, export a function that
   returns its class names, as `buttonClassName` does.

## Add a theme

A theme sets colors and nothing else. Its file has one
`[data-theme="<name>"]` block that defines exactly the names in
`src/themes/color-names.ts`, and a test says so. Emotiona's theme lives here.
Every other product keeps its theme in its own project, with its own test
against `@slotbench/ui/color-names`, along with any color only it uses. A
product imports the theme and sets `data-theme` on `<html>`.

## Style rules

- A part never imports its own CSS. A product imports `styles.css` once, before
  its own styles, so that its own rules of equal weight win.
- No CSS layers and no Tailwind classes. Each would change which rule wins.
- Classes are `ui-*`, or `button` and `button-*`. The library never names a
  product's class.
- Colors are written only in themes. Sizes, spacing and corners are in
  `src/tokens.css` and are the same for every product.
- A part's CSS states every value it needs, including one that Studio's general
  rules supply today. Only the reset and page defaults go in `src/base.css`.
- Storybook pages and stories use inline styles for their own layout.

## Sameness

Until Studio imports these styles, it has its own copy. Copy its values rather
than improving them. Before a part merges, compare the styles a browser computes
for it in Storybook with the same control in a running Studio, in every state,
at 1440px and 390px wide.
