# Studio style guide

The design language for Studio, sign-in and the verifier. Build screens from it, and cite rules by number. It comes from the [Studio redesign plan](../../plans/studio-redesign.md). When you add a pattern, add it here in the same pull request.

[Rules](#rules) · [Colour](#colour-roles) · [Type](#type-roles) · [Size and space](#size-and-space) · [Components](#components) · [Status](#status-values) · [States](#shared-states) · [Contrast](#contrast)

The [shared interface library](../../../libs/shared/ui/src) supplies the [Emotiona colours](../../../libs/shared/ui/src/themes/emotiona.css), [sizes and type](../../../libs/shared/ui/src/tokens.css) and [shared parts](../../../libs/shared/ui/src/styles.css). Its values take precedence over the examples here. [Studio’s stylesheet](../../../apps/emotiona/studio/src/styles.css) keeps the product colours and layouts.

"Desktop" is the 1280px form and "phone" is the 390px form. Studio is dark only, set in Inter, with tabular numerals.

## Rules

### Rule 1: Three surfaces, one border

Page content uses three surfaces: canvas, panel, well. Panels sit on the canvas. Wells (inputs, plots, reel windows) sit inside panels. Nothing nests deeper.

- **Raised:** a fourth tone for hover and selection, including the hovered menu item. Toasts and a few small fills use it too ([colour roles](#colour-roles)). Menus themselves use the panel tone.
- **Chrome:** the tone of the shell's frame: top bar, rail, inspector, dock and stage bar. The frame is not one of the three content surfaces.
- **Radii:** 12, 8 and 4. The exceptions are 10px for menus, toasts and the connection strip, and 20px for the top corners of phone sheets. Small parts such as menu items (6px) and swatches (3px) keep the radius given under [components](#components), and pills and circles are fully round.

The rule on each width:

- **Desktop:** Rail and inspector are chrome-toned columns, not cards, with one hairline between each and the canvas.
- **Phone:** Panels run nearly edge to edge with a 14px gutter. Sheets use the panel tone.

### Rule 2: Seven type roles, whole pixels, three weights

Display 28, Title 20, Heading 15, Body, Label 12, Eyebrow 11 caps, Figure 22. Weights 400, 550, 700. Numbers stay tabular. Eyebrows are grey, never mint. See [type roles](#type-roles).

- **Desktop:** Body 13px, rows 40px, controls 32px. Dense, for pointer and keyboard.
- **Phone:** Body 14px, rows 56px, controls 44px. Nothing below 12px except the 11px eyebrow and tab label.

### Rule 2a: The carousel is the one place Emotiona performs

The carousel is on sign-in only, not on Home. It has five slides, auto-advance and tabs, and each slide is an animated scene: reels spin to a win, the payout mix rebalances, a DNA helix turns over mutating genes, seeds drop into vessels, and checks draw their ticks. It uses the product's panels, type roles and data colours, so it previews the real screens. Its only mint is the progress line under the active tab, which is live progress. It always has a pause button, and it stands still when the system asks for reduced motion.

- **Desktop:** Full size beside the sign-in form.
- **Phone:** One card under the form, 44px tabs, names without numbers.

### Rule 3: Mint means forward

Mint fill is for one thing per screen: the action that moves the game on. Mint lines mark where you are (current stage, selected row edge, focus ring) and live progress. Mint is never a label colour, a toggle fill, or data. The one label in mint is the text of the "good or live" [chip](#chips) (Balanced, Searching).

- **Desktop:** The filled button is always top right of the stage header.
- **Phone:** The filled button is always in the dock above the stage bar.
- **In a tour:** The card's Next is the one filled button. The target is spotlit and the rest dims.
- **When it cannot run yet:** If the stage's own button is disabled until something is made on another screen, the button that goes there may be filled inside the empty panel. The disabled button is not mint, so one filled button remains. An example is Open Generate in Compare runs.

### Rule 3a: Status is an icon that carries the colour

The check's name and value stay in neutral text, so a column of results reads as text first and colour second. Amber text is kept for a value that changed or needs action. There are [four status values](#status-values).

- **Desktop:** 44px rows. A check expands in place to show its evidence.
- **Phone:** 56px two-line rows. Evidence opens in a sheet.

One exception: the Targets feasibility rows open in place at every width, phones included.

### Rule 4: Data owns its colours

Payout buckets use one fixed cool-to-warm ramp (slate, blue, violet, pink, amber) everywhere: bars, vessels, swatches, seed cells. Symbols use their art colours. Amber text means "changed or needs attention". No data series is mint.

One exception to the Swatch size, for Theme only: each sample in its color list is 24×14px at every width with a 1px `--color-muted` outline, so a dark color never reads as an empty checkbox. The 48px sample in the Theme inspector keeps its size and takes the same outline.

- **Both:** A bucket is the same colour on every stage and width.
- **Phone:** Swatches grow from 10px to 12px, so colour still reads next to larger text.

### Rule 4a: Comparison series share a hue and differ by treatment

Natural, planned and final are the same quantity at three moments, so they take the range's own colour: natural faded (38% opacity), final solid, planned a 2px dashed line. No series gets mint, amber or violet by convention, and table numbers are never coloured by column.

- **Desktop:** Legend and a one-line note sit under the chart.
- **Phone:** The same chart, five groups across. The legend wraps.

In Analyze, each range or payout chart control announces its series and values. The exact payouts chart uses a labelled log scale. Its rows use the same figures, including unavailable values, and keep the planned figure in the inspector on phone.

When a run has no natural odds at all, leave Natural out of the chart, legend, columns, inspector and announcements together, and give the reason once in the panel’s footer. Phone tables then show Planned beside Final. Never leave it out for a zero or a single missing figure.

### Rule 5: One place for the next step

Every stage declares one primary action and at most two secondary ones. The shell places them. While a run is in progress nothing is filled: Pause is secondary and the progress bar carries the mint.

- **Desktop:** Right end of the stage header, which does not scroll.
- **Phone:** A 64px dock pinned above the stage bar. Secondary actions collapse to one icon button.

Use `StudioEditor.actions` in `model/registry.ts` as a pure function without hooks. Return a primary action and up to two secondary actions. Set `running` for an unfilled primary or return `undefined` for no slot. The action slot subscribes to the draft revision, mode, selection and pending state. Use `resolveStageActions` in `studio/shell/actions.tsx` for other consumers. It excludes unavailable stages and includes the shell's Continue action when Game has no declaration and Targets is available. An unapplied edit disables the primary and secondary actions until it is applied or discarded. Stage navigation remains available to return to the editor.

For live results, expose a stable per-draft signal through `StudioEditor.actionState`. The shell reads `actions`, `heading` and `stageSubtitle` again when the signal changes. Use `quiet` for icon-led toolbar actions and Run again beside Skip to Generate. Give standalone actions the bordered secondary treatment. Running Stop and End tour stay quiet. An editor's `heading` can supply a status badge and an inspector action. A badge with `badgeTone: "good"` uses the positive status style and replaces the subtitle on phones. A neutral badge keeps the subtitle on phones. The inspector action opens the phone sheet. A stage header may also show one status chip through `heading.status`. It sits beside the actions above 1080px and takes the subtitle's place at 1080px or less, and the title then keeps at least 220px. Targets uses it for feasibility: a neutral chip whose 14px icon alone carries colour. Set `scrollWorkspace` for a desktop stage whose content scrolls below its heading. Keep shell layout and button styles in the shell.

The shell reserves `--studio-dock-height` only when the dock is present. The phone stage bar and dock together set `--studio-dock-offset`. Add the bottom safe area once when positioning content or toasts.

### Rule 5a: Playtest's one mint button is Spin

Playtest has no next step, so nothing is filled in its header. Spin is the only mint on the screen. Toggles that are on are white, and a win is a white outline with the rest of the grid dimmed. Playtest is a rail tool, not a seventh stage.

Every entry to Playtest focuses the cabinet, which shows a 2px action ring on `:focus-visible` only, so Space spins on arrival. Another focused control keeps its native Space. Spin's `Space` key is a visual hint (`aria-keyshortcuts` carries the meaning) and hides, without resizing Spin, whenever Space would not reach it.

- **Desktop:** Spin sits under the reels, 48px tall, with Space as its key.
- **Phone:** Spin is in the dock, 52px tall, where every other stage keeps its main action.

### Rule 6: Lists are rows, one item opens in the inspector

Collections are hairline-divided rows inside a single panel, never a card per item. Selecting a row marks it (raised, mint edge) and opens its editor. With nothing selected the inspector shows the [game summary](#game-summary). One exception to inspector-only editing: on desktop, a Paylines row carries an enable switch beside its row button.

- **Desktop:** The inspector is a persistent 320px right column with Inspector and Preview tabs, plus further tabs for Math, Issues and Jobs. Rows show hover.
- **Phone:** Rows are two-line with a chevron. The same inspector content opens as a bottom sheet. Done returns focus to the opening row. More › Inspector also opens the tabs when there is no row to select.

Symbols pairs a read-only weight table with a share bar in the symbols' art colours. The header counts the symbols and the enabled weight. The bar draws weight, so it is labelled “Share of weight” and has a legend of names and percentages, in three columns on phones. Disabled symbols are left out of all three. A line under the legend compares one symbol's weight with its stops on the active mode's reels, or its chance per cell with independent cells. Pointing wins over focus, and focus over the selection; the other segments dim to 35%. Each row's description carries the same sentence, so the visible line is hidden from assistive technology. The phone row keeps weight as the figure, puts tier and clustering beneath the name and payout beneath the weight, and its symbol button is at least 44px tall. The inspector shows pays and stops with links that carry the selected symbol to Paytable or Reels. Under Symbol settings, “Disable or delete” says what blocks removal before the designer starts, with a button to the section that fixes it.

#### Game summary

One summary serves Overview, Symbols with nothing selected, and the other places a section has nothing selected. It opens with a status row for paytable rows that need attention, which never blocks Continue, then lists Grid, Symbols, Reels, Paylines, Features and Max win for the active mode. Desktop leaves the target RTP and hit rate to the rail footer. Phones have no rail, so their list starts with both. Overview and Symbols have no header subtitle. Phones show the summary under the Overview grid.

Register panel views through `StudioRegistry.panels` and stage-specific editors through `StageInspector`. Switching tabs keeps inspector input mounted, including unapplied changes. Arrow keys, Home and End move among available tabs. Finish or discard an unapplied edit before dismissing the Inspector or phone sheet. Win rules puts Apply and Discard below the desktop heading and inside the phone sheet. The actions follow Priority when the field is visible and stay reachable when another tab hides it. Place the actions in the phone dock when edits start outside the sheet. Keep the sheet open through Back and Forward until the edit is resolved. Rotating an open sheet into the desktop inspector retains the editor and its unapplied input. Between 641px and 1000px the inspector opens on demand below the stage header so stage actions and connection recovery remain accessible.

When a phone inspector sheet opens, focus starts on the active utility tab. A keyboard command that explicitly enters editing can set `data-inspector-focus-request` on its inspector content and `data-inspector-entry` on the intended native control. Clear the request after focus arrives. The sheet uses the first visible, enabled entry in the request and falls back to the active tab if none is eligible. Closing the sheet returns focus to its opener.

### Rule 7: The workflow is the navigation

Six stages with state (done, current, optional, locked) are the only primary navigation. A tick says what Studio can prove about the current draft, so a visit alone never earns one. The rail numbers the stages, and [stage marks](#selection-and-position) shows how each state is drawn. A stage's sections belong to it, not to a second tab row. [Stage state](../../plans/studio-redesign.md#stage-state) says when each state applies.

- **Desktop:** A 216px left rail: stages, with the current stage's sections nested beneath. It collapses to 56px. Content starts 48px from the top. The footer is the one persistent place for the target RTP and hit rate. Open, it shows at most two decimals. Collapsed, it stacks “RTP” and “Hit” with whole percentages above the toggle, labels at 11px and values at 12px bold. A shortened name or figure is read out in full. Pointing at the figures, or keyboard focus on the toggle, shows both in full in the rail tooltip, always when collapsed and only when a figure is rounded when open.
- **Phone:** The six stages stay in the bottom bar, as icons and names, with a tick or dash badge. Sections become one horizontally scrolling strip, 56px tall.

## Colour roles

All colour tokens are in the `--color-*` family. Use the role that matches the element. Use `color-mix()` with the same token for translucent fills, chart bands and overlays.

| Token                       | Role                                                                                                                                                                                       | Value                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `--color-canvas`            | Surface: page                                                                                                                                                                              | `#0b0f16`              |
| `--color-card`              | Surface: panel, sheet, dialog, menu                                                                                                                                                        | `#131923`              |
| `--color-input`             | Surface: well (inputs, plots, reel windows)                                                                                                                                                | `#0c111a`              |
| `--color-raised`            | Hover and selection, including the hovered menu item. Also the fill of toasts, secondary buttons, neutral chips, key caps, skeletons, the grey status circle and a disabled primary button | `#1a2230`              |
| `--color-raised-hover`      | Hovered secondary button                                                                                                                                                                   | `#232d3d`              |
| `--color-row-hover`         | Hovered table row or stage                                                                                                                                                                 | `#161d29`              |
| `--color-chrome`            | Shell frame: top bar, rail, inspector, dock, stage bar                                                                                                                                     | `#0e131b`              |
| `--color-line`              | The one border and hairline                                                                                                                                                                | `#252d39`              |
| `--color-line-strong`       | Control, menu and dialog outlines, slider track                                                                                                                                            | `#364557`              |
| `--color-foreground`        | Text                                                                                                                                                                                       | `#f1f5fc`              |
| `--color-secondary`         | Supporting text, toggle "on" track                                                                                                                                                         | `#bcc7d8`              |
| `--color-muted`             | Labels and eyebrows                                                                                                                                                                        | `#a5b6cc`              |
| `--color-locked`            | Locked stage labels only, never other text                                                                                                                                                 | `#7d8aa0`              |
| `--color-action`            | Mint: main action fill, position marks, live progress, good or live chip text                                                                                                              | `#68e5ca`              |
| `--color-action-ink`        | Text on mint                                                                                                                                                                               | `#092622`              |
| `--color-action-hover`      | Hovered main action                                                                                                                                                                        | `#86ecd6`              |
| `--color-action-soft`       | Behind passed icons, done stages and live chips                                                                                                                                            | `#203b3d`              |
| `--color-warning`           | Attention icon, changed or attention value                                                                                                                                                 | `#ffc384`              |
| `--color-warning-soft`      | Behind attention icons, chips and the connection strip                                                                                                                                     | `#382925`              |
| `--color-warning-line`      | Connection strip border                                                                                                                                                                    | `#5a4030`              |
| `--color-danger`            | Failed icon, field error outline, destructive button                                                                                                                                       | `#ff8f9c`              |
| `--color-danger-soft`       | Behind failed icons                                                                                                                                                                        | `#3a2228`              |
| `--color-feature-retrigger` | Retrigger labels on the feature canvas                                                                                                                                                     | `#cab4ff`              |
| `--color-feature-effect`    | Default expand and lock effects in the reel grid                                                                                                                                           | `#ab97f8`              |
| `--color-skeleton-sheen`    | Moving highlight over `--color-raised` in a skeleton                                                                                                                                       | `#263143`              |
| `--color-scrim`             | Dim behind a sheet or dialog                                                                                                                                                               | `rgba(5, 8, 13, 0.62)` |
| `--color-shadow`            | Menu, toast, dialog and sheet shadows                                                                                                                                                      | `rgba(4, 8, 14, 0.6)`  |
| `--color-win`               | Fill of a winning tile, inside its white outline                                                                                                                                           | `#202b3c`              |

A toggle that is on has a `--color-secondary` track and a `--color-canvas` knob. That is what "white, not mint" means in Rule 5a.

The hex-colour check covers Studio's stylesheets and presentation code, including lazy views. Symbol art and starter symbol colours, serialized theme-kit defaults, and the landscape artwork own their palettes. The Theme field's literal hex example is instructional copy. A theme or verified visual kit can supply its own `--tk-*` values inside the game preview, including the expand and lock accent. Studio's chrome keeps the shared colour roles.

### Bucket ramp

| Token              | Range                 | Value     |
| ------------------ | --------------------- | --------- |
| `--color-bucket-0` | First (no win), slate | `#64748a` |
| `--color-bucket-1` | Second, blue          | `#5ebef2` |
| `--color-bucket-2` | Third, violet         | `#a18aff` |
| `--color-bucket-3` | Fourth, pink          | `#ed91ce` |
| `--color-bucket-4` | Fifth, amber          | `#ffbd7d` |
| `--color-bucket-5` | Sixth, indigo         | `#6789fd` |

Later ranges cycle from the second colour: the seventh range takes `--color-bucket-1`.

Sampling uses a neutral estimate line, a dashed reference and a translucent confidence band. Export and the offline verifier keep the symbol artwork colours when they render recorded rounds.

## Type roles

Type, radius and size tokens have their own prefixes, so that Tailwind does not read them as colours. Use the corresponding `.ui-display`, `.ui-title`, `.ui-heading`, `.ui-body`, `.ui-label`, `.ui-eyebrow` and `.ui-figure` classes.

Text symbols in reel tiles scale between `--text-glyph-compact` (10px), `--text-glyph-standard` (16px) and `--text-glyph-large` (24px). Dense grids cap text glyphs at `--text-glyph-dense` (14px) and give wrapped glyphs the full height of their badge. Symbol artwork fills its own glyph box.

| Token            | Role                                      | Size / line                     | Weight | Also                         |
| ---------------- | ----------------------------------------- | ------------------------------- | ------ | ---------------------------- |
| `--text-display` | Display: the page title on Home           | 28 / 34px                       | 700    | tracking −0.6px              |
| `--text-title`   | Title: stage or page title                | 20 / 26px                       | 700    | tracking −0.3px              |
| `--text-heading` | Heading: panel, section, dialog           | 15 / 20px                       | 700    | tracking −0.1px              |
| `--text-body`    | Body                                      | 13px desktop, 14px phone / 20px | 400    |                              |
| `--text-label`   | Label: field names, captions, table heads | 12 / 16px                       | 550    | muted                        |
| `--text-eyebrow` | Eyebrow                                   | 11 / 16px                       | 550    | caps, tracking 0.07em, muted |
| `--text-figure`  | Figure: a headline number                 | 22 / 26px                       | 700    | tracking −0.3px              |

Weights are `--font-weight-normal` (400), `--font-weight-medium` (550) and `--font-weight-bold` (700). Use no others. Button text is 550 at 13px (14px on phone), and 700 on the main and destructive buttons. Identifiers such as run ids are 12px monospace.

## Size and space

| Token                | Role                                            | Desktop       | Phone         |
| -------------------- | ----------------------------------------------- | ------------- | ------------- |
| `--control-height`   | Buttons, fields, segmented controls, menu items | 32px          | 44px          |
| `--row-height`       | Table and list rows                             | 40px          | 56px          |
| `--radius-panel`     | Panels, dialogs                                 | 12px          | 12px          |
| `--radius-control`   | Buttons, fields, wells, rows' tiles             | 8px           | 8px           |
| `--radius-chip`      | Chips, key caps                                 | 4px           | 4px           |
| `--radius-overlay`   | Menus, toasts, connection strip                 | 10px          | 10px          |
| `--radius-sheet`     | Top corners of a sheet                          |               | 20px          |
| `--radius-menu-item` | Menu items and other compact controls           | 6px           | 6px           |
| `--radius-swatch`    | Swatches and small plot marks                   | 3px           | 3px           |
| `--radius-hairline`  | Thin marks and sheet handles                    | 2px           | 2px           |
| `--radius-pill`      | Fully rounded pills and tracks                  | Fully rounded | Fully rounded |
| `--radius-circle`    | Round dots and markers                          | 50%           | 50%           |
| `--space-4`          | Spacing step                                    | 4px           | 4px           |
| `--space-8`          | Spacing step                                    | 8px           | 8px           |
| `--space-12`         | Spacing step                                    | 12px          | 12px          |
| `--space-16`         | Spacing step, panel padding                     | 16px          | 16px          |
| `--space-24`         | Spacing step                                    | 24px          | 24px          |
| `--space-gutter`     | Edge of the work area                           | 24px          | 14px          |

Space things with the five steps: 4, 8, 12, 16, 24. The phone's 14px gutter is the one exception. The phone's section strip pills are fully rounded. Rule 3a's status rows are the other row height: 44px on desktop, 56px on phone.

Shell sizes: top bar 48px (phone 52px), rail 216px or 56px, inspector 320px, dock 64px, phone stage bar 64px.

Wide desktops: at Full width from 1600px (`@media (min-width: 1600px)` with `.studio-preview[data-wide="true"]`), related panels sit side by side and tables of rows stop at 1100px. A left column is at least 308px. Charts, totals and toolbars keep the full width, because more width gives a chart more detail. The rule reads the window, so the rail and inspector resize panels without restacking them. Below 1600px, and in Centered, panels stay stacked.

## Components

Each page sets `data-theme="emotiona"` on `<html>`. Studio imports the shared styles and theme once after Tailwind so sign-in and the verifier can use the same classes. Every focused control shows a 2px `--color-action` outline at 2px offset.

| Part      | Classes and state                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button    | `.button` is quiet. Add `.button-primary`, `.button-secondary` or `.button-danger` and optionally `.button-icon`.                                                                                                                                                                                                                                                                               |
| Field     | `.ui-field` with `aria-invalid="true"` for an error. Use a labelled native range input for a slider. A switch uses `.ui-toggle` with `aria-checked`.                                                                                                                                                                                                                                            |
| Selection | Shared `.ui-segmented` uses `aria-checked` for segmented values and `aria-selected` for panel tabs. Existing `.ui-segments` controls can use `aria-pressed` for the active button. Navigation strips use `aria-current="page"`.                                                                                                                                                                 |
| Chip      | `.ui-chip` with optional `.ui-chip-good`, `.ui-chip-attention` or `.ui-chip-win`. Add `.ui-dot` and, for live progress, `.ui-dot-live`.                                                                                                                                                                                                                                                         |
| Panel     | `.ui-panel` with `.ui-panel-header`, `.ui-panel-body` and `.ui-well`.                                                                                                                                                                                                                                                                                                                           |
| Rows      | `.ui-table` with `.ui-number` on numeric cells, or `.ui-row` for a list. Use `aria-selected="true"` for selection.                                                                                                                                                                                                                                                                              |
| Overlays  | `.ui-menu` with `.ui-menu-item`, `.ui-key` and `.ui-menu-divider`. Pair `.ui-dialog` or `.ui-sheet` with `.ui-scrim`. Add `.ui-dialog-sheet` and `.ui-confirm-scrim` for a desktop dialog that becomes a phone bottom sheet with `.ui-dialog-actions`.                                                                                                                                          |
| Data      | `.ui-swatch`, `.ui-stack`, `.ui-progress` and `.ui-tile` with `.ui-tile-win` or `.ui-tile-dim`. Get the CSS colour from `bucketColor(index)` in `model/bucket-color.ts`, with zero for no win.                                                                                                                                                                                                  |
| Status    | `.ui-status` with `data-status` set to `passed`, `attention`, `failed` or `skipped`, and `.ui-status-row` for Rule 3a rows (`Status`, `StatusRow` from `@slotbench/ui/status`). Give the icon an accessible name or hide it from assistive technology when adjacent text already announces the state.                                                                                           |
| States    | `.ui-empty` (`EmptyState`), `.ui-skeleton` and `.ui-skeleton-rows` (`Skeleton`), `.ui-error` (`ErrorState`), `.ui-field-error` (`FieldError`), `.ui-toast` and `.ui-toast-host` (`Toast`, `ToastHost`) from their `@slotbench/ui` parts. `.ui-connection-strip` (`ConnectionStrip`) stays in `stage-kit/`. On the phone, `.ui-toast-host` offsets above `--studio-dock-offset` (default `0px`). |

### Buttons

One mint fill per screen. Height `--control-height`, radius 8, side padding 12px (phone 16px).

| Kind        | Look                                          | Hover                    |
| ----------- | --------------------------------------------- | ------------------------ |
| Primary     | Mint fill, ink text, 700                      | `--color-action-hover`   |
| Secondary   | Raised fill, strong outline, text colour      | `--color-raised-hover`   |
| Quiet       | No fill or outline, secondary text            | Raised fill, text colour |
| Icon        | Square, quiet or secondary, with a title      | As its kind              |
| Destructive | Red outline and red text, no fill, never mint |                          |

Disabled is 42% opacity and takes no pointer. A disabled primary button is instead raised, with a `--color-line` border and muted text at full opacity. When the screen does not already show why, say what it waits for beside the control that would enable it.

An exact fraction or an identifier behind a figure or heading opens from a 20px quiet info icon button after it, with a 44px target on the phone. The text itself has no dotted underline.

### Notes on a panel

A note about a panel’s figures sits in that panel, not loose below it. A verdict on the figures goes in the header with its status icon. A method, limit or coverage note goes in a footer above a `--color-line` hairline, in muted label text.

### Tour steps

A 2px `--color-foreground` outline marks the target against a 60% dim layer. The 340px desktop panel sits beside it. The phone sheet replaces the dock above the 64px stage bar. Reserve its measured height when scrolling a control into view. When a modal inspector opens, keep the card inside its focus trap.

Use a 3px mint line for step progress. The live tour puts the stage and step in the eyebrow and the remaining time beside Pause. Next is the only filled action during playback. End tour stays quiet. Reduced motion starts paused and hides the virtual cursor.

### Tour entry

Tour is a quiet button with the live tour’s cursor and the word “Tour”, before the avatar. Below 1100px the word hides, the accessible name stays and it is a 32px icon button. Jump to drops its “Ctrl K” key when a crowded bar leaves no room for it. The phone account bar shows it as a 44px icon button, and in a game it is a row in More.

It opens a 312px popover, or a sheet on phones, holding in order: the live tour, End tour while a tour runs, the notice for an unapplied edit, the tour for this section or stage, and All tours, a disclosure that is closed on each opening. Its launchers are secondary or menu rows, never mint, because the page keeps its one primary action. The popover sits 12px from the window’s right edge and 8px under the button, or under the lowest action button it would cover, and opening All tours never moves it.

### Fields

- **Text and number:** `--control-height`, well fill, strong outline, radius 8, side padding 10px, 550.
- **Slider:** Secondary-coloured control with a visible focus ring. Keep the native keyboard interaction and give the input a visible label.
- **Toggle:** 36×20px (phone 44×26px). Off is a strong-line track with a muted knob.
- **Error:** see [field error](#shared-states).

### Segmented controls and section strip

- **Segmented:** a well with a `--color-line` border and 2px padding. The chosen segment is raised, with a 2px mint inner edge at the bottom, including multiline choices. Use `Segmented` from `@slotbench/ui/segmented` for values and `Tabs` with `TabPanel` from `@slotbench/ui/tabs` for panel switches such as Features’ Flow, Rules and Test. Connect each tab to its panel. Arrow keys select and focus the next enabled choice and wrap at the ends. Only draft edits enter undo history.
- **Inspector sub-tabs:** flat, equal-width tabs on a continuous hairline. The selected label is bold with a 2px mint edge along its tab. Use `InspectorTabs` with linked panels, leaving hidden panels mounted and inert. Left and Right select and focus enabled tabs, and Home and End jump to the first and last enabled tab. Use 44px controls in the phone sheet. Leave 28px between the hairline and panel content. The shell's utility tabs keep their raised selection. An actual stage change returns an open Preview to Inspector unless a panel was explicitly requested.
- **Section strip (phone):** 36px pills on the panel tone. The chosen pill is raised, strong-outlined, with the same mint edge.

### Chips

State, never action. 20px tall (phone 22px), radius 4, 11px (phone 12px) at 550.

- **Neutral:** raised fill, secondary text.
- **Good or live:** mint on `--color-action-soft`, with a tick (Balanced) or a pulsing dot (Searching).
- **PAR evidence:** Verified Run has a tick and the good chip only when the scope and eligibility both verify the run. Draft Math Spec uses the neutral chip. Development Run and unverified run evidence use the attention chip.
- **Attention:** amber on `--color-warning-soft`, with a dot (Draft · not saved).

### Panels

Panel fill, one `--color-line` border, radius 12. A panel header is at least 48px tall with 16px side padding. The body has 16px padding. Wells inside use radius 8.

### Rows

- **Table:** 32px header in label type, rows `--row-height`, hairline between rows, 12px cell padding (16px at the outer edges). Numbers align right. Hover uses `--color-row-hover`. A selected row is raised with a 2px mint left edge.
- **Phone list:** two lines and a chevron, `--row-height`, hairline between. A selected row is raised with a 3px mint left edge.

Long Operations lists initially show five rows. Put Show all beside the list so it can expand in place and preserve the section order.

Home is an exception to inspector selection. The game row opens an editable save directly, and an adjacent Actions button holds management controls. Hover raises the row and underlines the name only over the open button, and keyboard focus rings the whole row. Names clamp to two lines on desktop and end in an ellipsis on phones. On phones the two-line row keeps the name, progress, edit date and status. Names, edit dates and actions are available as soon as the saved-games list opens. Kind, target RTP, progress and generation status fill in from a separate read for each page of Studio drafts. Pending or unavailable details use neutral placeholders.

Home shows one of two orders, and the page order always matches the visual order. A library the list has confirmed empty leads with templates and the tour, then Personal library. Every other state, including loading and failure, shows saved games, Personal library, templates and the tour. A load error stands where the list is and never beside an empty message.

Template tiles show the first three stops of five reels in the template's own art, the title, its kind as plain muted text and its description. They fill two columns. On phones a 56px tile keeps the middle row, kind and title. Personal library is a bordered disclosure, 48px tall and 56px on phones.

### Menus

Panel fill, strong outline, radius 10, 4px padding, shadow. Items are `--control-height` with radius 6 and secondary text. The hovered item is raised. A key cap sits at the right, and a hairline separates groups.

Home's Actions popover is a left-aligned menu: the visibility line first, with the game kind and target RTP on phones, then the actions, a hairline and Delete in danger. Items are 44px on phones.

The Development label of an unreleased build is a button that opens a small popover. It layers over the account menu and the phone More sheet, and dismissing it leaves them open.

### Sheets and dialogs

- **Sheet (phone):** from the bottom, panel fill, top corners 20px, a strong line on top, a 36×4px grab handle, 16px side padding, scrim behind. Used for the inspector and confirms.
- **Dialog (desktop):** panel fill, strong outline, radius 12, 16px padding, shadow, scrim behind.
- **Chooser:** New game is a name field over a radio list of rows in one well. The chosen row is raised with a mint left edge (2px, phone 3px), and only the list scrolls on a short screen.

### Jump to

Jump to uses a modal menu surface with a 44px search row, grouped results, and
the shared keycaps. Keep focus in the search field while the arrow keys move
the active result. Use the raised tone for that result. A locked destination
stays searchable and carries the same reason shown in the stage navigation.
Section and symbol results use the shell's navigation and inspector, and
actions use the current stage's action registry. Dismissing the palette
returns focus to its opener. Selecting a result lets the destination take
focus.

Studio shortcuts yield to text entry, input method composition, menus, sheets,
dialogs, and active guided tours, including transitions between cards.
Shortcut actions follow the same availability and pending-edit rules as the
controls they invoke.

### Ask Studio

On Home, **Start from a prompt** is a secondary action between Reopen draft and New game. On phones it spans the heading's width below the title and New game row. Keep it available while the game list is empty or unavailable. It opens the same Ask Studio bar over Home, with the phone bar 12px above the bottom and the conversation in a sheet. The new game proposal offers Create game and Discard. Create game carries the conversation into Studio, where it opens pinned on desktop, expanded below 1200px, and in the sheet on phones.

- **Button:** beside Jump to, 170px with a `/` key cap, icon only below 1200px and on phones. Pressed, it is raised with a mint edge below.
- **Bar:** floats 20px above the foot of the workspace, at most 640px wide, panel fill, strong outline, radius 10, shadow. Its field row is 44px (phone 48px). Above the row it shows only the last message and its answer. Collapse and Escape step back one form at a time.
- **Expanded:** the same bar, up to 580px tall, with a header and the conversation. On phones it is a sheet 84% high whose field grows with the text.
- **Replies:** one card each. An applied change lists old → new, the figures Studio recomputed and Undo. A change that waits has a warning outline, its reasons, Apply and Discard. Words from a model or a game are plain text.
- **Waiting:** the elapsed seconds and Cancel. One message runs at a time.
- **Answer:** Studio's figures lead: a title with the shown figure and its target, then a table of where wins come from. It carries a "No change" chip and no Undo.
- **Choice:** when a request could mean several things, one chip per meaning plus Never mind. The chosen chip is raised with a mint edge below, and the change it makes is an ordinary applied change. Once the game changes, the chips are disabled and say so.
- **Hand-off:** a long run is never started here. The card's one button opens the stage with the values set.
- **Proposal:** Studio's figures now and after, then what would change, with Apply, Discard and a preview toggle. A card the game has moved past offers Recalculate instead of Apply. Apply asks about planned payouts at risk, as the panels do.
- **New game:** a described game lists its grid, symbols, features and targets, then its instant figures beside their targets and what those leave out. Planned payouts at risk are counted on one line that opens to list them. Create as new game asks first when the open game has unsaved changes. Replace this game is one undo step, and waits while an inspector edit is unapplied. A game Studio can't build gets the reason and a starter to open instead.
- **Preview:** proposed values are drawn in place in the paytable and Targets, the old one struck through and the new one dash-underlined, in a dashed outline. A dashed strip above the stage says so and ends it; on other stages the strip says where to look. A preview never changes the draft.
- **Pinned:** in windows 1200px and wider a pin docks the same conversation as a column at the right edge, beside the inspector: 320px below 1320px, then 360px. Its header sentence has its own line and X hides it without unpinning; opening it again shows the column. Each device remembers the pin. Below 1500px the rail shows icons only while the column is open, without changing the rail setting. Below 1200px a pinned chat opens expanded, and phones have no pin. Moving between bar and column keeps the typed text, caret, scroll position and waiting card. A stage that can be narrow beside the column answers to its own width with a container query, scoped to `.has-chat-column`, so it looks as before unpinned.
- **Pointed and applied:** pointing at a change marks its cell or range with a dashed outline and the new value. After Apply, changed paytable cells stay amber until the next edit, with one brief ring unless motion is reduced.
- **Connect:** without a connection, the panel takes the place of the field: an icon, what connecting means, one secondary button and a quiet way out. While OpenRouter's tab is open it says so and offers Cancel. How a sign-in ended is said above the same panel.
- **Source badge and menu:** 24px (phone 32px), a dot that is mint only when the source can answer, and the source with its kind of model; phones drop the source's name. The menu is 260px, at the chat's edge. A tick marks the choice, a switch sets “Private models only”, and Disconnect comes last, past a divider.
- **Models:** the list takes the conversation's place, with Paid and Free segments and a search field. A row has the name, the prices and an estimate for one message. The default comes first and says so. A tick marks the one in use, and nothing changes until pressed.
- **A failed message:** what happened, that nothing changed, and the choices that help. Studio never switches the source or model, or sends again, by itself. A paid reply has its cost below it.

### Selection and position

Selection is a raised surface plus a mint edge: left on rows, bottom on segments and strip pills.

| Stage mark           | Rail                                                                    | Phone stage bar                                                              |
| -------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Not started          | Number in a strong-line ring, secondary text                            | Muted icon and label                                                         |
| Current              | Raised row, 3px mint bar at the left, number in mint inside a mint ring | 3px mint bar on top, text colour                                             |
| Done                 | Mint tick on `--color-action-soft`                                      | Tick in `--color-action-ink` on a 14px mint circle at the icon's upper right |
| Optional, not passed | Number, with "optional" at the right of the row                         | No extra mark                                                                |
| Optional, passed     | Muted dash in the strong-line ring, with "optional"                     | Dash in `--color-foreground` on a 14px `--color-line-strong` circle          |
| Not done             | Number, with a short note at the right of the row                       | No extra mark                                                                |
| Locked               | `--color-locked` label, lock in a dashed circle                         | `--color-locked` icon and label                                              |

The rail shows a stage's number in a 20px circle, and a tick, a dash or a lock takes its place. A current stage shows its number and no note, except "optional", because its own page says the rest.

Notes are 11px and at most three words. They are muted, or `--color-warning` for an unapplied edit, a Targets problem or a shortfall. The note shortens before the stage name does. The full reason is the button's description, and its tooltip on hover and keyboard focus. The collapsed rail adds the stage name and its keys. Phones have no room for notes, so there only the description carries them. A phone badge has a 2px `--color-chrome` ring. Marks change without an animation or an announcement.

The phone bar shows stage icons instead of numbers. In the collapsed rail only the circles remain. Playtest sits below the stages, past a hairline, with a play icon in place of the circle.

A stage name under a phone bar icon is 11px at 550.

### Data marks

- **Swatch:** 10px (phone 12px), radius 3. Theme color samples are the Rule 4 exception.
- **Mode picker:** Desktop Game headers show nothing for one mode. With more, a muted “Mode” label sits 8px before the control. Two or three modes with labels of 14 characters or fewer use segments when the stage header is at least 720px or 840px wide; otherwise a 96–160px select. Phones keep the plain select.
- **Stacked bar:** 14px tall, radius 4, 2px gaps on a well.
- **Progress bar:** 6px tall, radius 3, mint fill on a well. Generate uses 8px for its headline. Keep the live count and estimate independent of playback.
- **Payout vessels:** 176px tall on desktop and 150px on the phone. Fill from the bottom in the bucket colour, mark the minimum with a dashed line and the cap at the top. Outline the selected vessel with `--color-secondary`. Stop the drops and fill transitions under reduced motion.

### Win highlight

A winning tile has a white outline on `--color-win`. Everything else dims. A win's amount is a chip with a white fill and canvas-coloured text.

## Status values

The icon carries the colour (Rule 3a). Each icon sits in a 20px circle, and the name and value beside it stay neutral.

| Value              | Icon           | Colour                          | Use for                                                       |
| ------------------ | -------------- | ------------------------------- | ------------------------------------------------------------- |
| Passed             | Tick           | Mint on `--color-action-soft`   | The check ran and holds                                       |
| Needs attention    | Amber triangle | Amber on `--color-warning-soft` | Usable, but someone should act                                |
| Failed             | Cross          | Red on `--color-danger-soft`    | The check ran and does not hold                               |
| Skipped or not run | Grey dash      | Muted on `--color-raised`       | No result: nothing to check, or an earlier failure stopped it |

## Shared states

[Slice 5](../../plans/studio-redesign.md#slice-5-shared-states) builds these as components.

| State                | What it is                                                                                                    | Rules                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Empty list**       | Centred tile, heading, one sentence, actions                                                                  | Says what is missing and offers the one action that fixes it. That button may be filled, because it is the next step                              |
| **Nothing selected** | The inspector's [game summary](#game-summary), with a line on what to select                                  | The inspector is never blank and never an illustration                                                                                            |
| **Skeleton**         | Bars and tiles in the shape of what is coming                                                                 | Shown after 300ms. No full-page spinner and no mint                                                                                               |
| **Load error**       | Failed icon, what failed, whether work is safe, then one way forward (Try again) and a quiet Copy details     | Red is on the icon only                                                                                                                           |
| **Field error**      | Red outline, and a message under the field saying what is accepted, beside a red cross                        | The message is neutral text. The typed value stays                                                                                                |
| **Confirm**          | Desktop dialog with actions at the right. Phone bottom sheet with full-width 44px buttons, destructive first  | Only for what Undo cannot reverse. The title is the question, the button repeats the verb, and the destructive button is red-outlined, never mint |
| **Toast**            | Raised box, strong outline, radius 10: status icon, message, Undo, dismiss                                    | Confirms something that just happened. One at a time, six seconds. Bottom left on desktop, above the dock on phone                                |
| **Connection strip** | Attention icon, sentence and Retry, on `--color-warning-soft` with a `--color-warning-line` border, radius 10 | Under the top bar on every screen until it clears. Amber, because nothing is lost                                                                 |
| **Locked stage**     | Muted label (`--color-locked`), dashed circle and a lock mark                                                 | See below                                                                                                                                         |
| **Running action**   | Searching chip, Pause (secondary) and Stop (quiet), mint progress bar, count and time left                    | Nothing is filled while work runs. The rail shows the percentage on the stage                                                                     |

**Locked stage.** Analyze and Export carry the lock mark while the game has no generation result, but both stay enterable. Only the sections that need a result are locked. The lock mark and each locked section show the tooltip "Generate or select a result first" on hover, focus or tap. Parameter sweep, Compare runs, Readiness and the draft PAR sheet stay open. [Stage state](../../plans/studio-redesign.md#stage-state) lists every section and says what happens on a link to a locked one. While Studio is still checking for a result, those sections show four skeleton rows labelled "Checking the result".

## Payout mix

Align stacked-bar labels, bars and totals on desktop. Put the label and total above each bar on the phone. Keep each range's colour across both bars, its desktop row and the inspector.

Show average pay as RTP contribution divided by chance, in multiples of the active wager. Use a dash when a range has zero chance or an unknown return. In the range inspector, amber identifies values moved by the rebalance. One Undo restores the entire gesture.

## Contrast

Ratios from the design study, on panel `#131923` unless noted:

| Foreground                                                        | Ratio  |
| ----------------------------------------------------------------- | ------ |
| Text `#f1f5fc`                                                    | 16.1:1 |
| Secondary `#bcc7d8`                                               | 10.3:1 |
| Muted `#a5b6cc`                                                   | 8.5:1  |
| Mint `#68e5ca`                                                    | 11.5:1 |
| Amber `#ffc384`                                                   | 11.2:1 |
| Ink `#092622` on the mint button                                  | 10.4:1 |
| Locked `#7d8aa0` on the rail                                      | 5.3:1  |
| Danger `#ff8f9c` (computed from the hex values, not in the study) | 8.1:1  |

The study did not check Safari, Firefox, screen readers or a physical phone. It gives no ratios for text on raised or soft fills, for the bucket colours, or for borders and focus outlines. Check those where a screen relies on them.
