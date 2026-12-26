# Slotbench shared interface library

**Status:** active

Proposed on Dec 25, 2026 from a design discussion with the owner. Merging this plan authorizes its eleven slices, with the merge policies below. No slice authorizes a production promotion or a server or repository setting.

[Planning index](../plans.md) · [Decisions](#decisions) · [Design](#design) · [Proposals](#proposals-the-owner-has-not-confirmed) · [What can start together](#what-can-start-together) · [Slices](#slices) · [Set aside](#considered-and-set-aside) · [Risks](#risks)

**Goal** Slotbench has one library of React interface parts that looks like Emotiona does today. Emotiona uses it, Mechanaria's editor is built from it in its own colors, and Scenaria can join later. After Slices 1 and 1a, this library no longer holds the editor back.

## Why

Emotiona has a settled look and no library behind it. A second product would have to copy it.

Measured on Dec 25, 2026:

- The look is mostly class names. `styles.css` in Studio has 1,768 lines. Over 1,000 of them are the colors, the sizes and the shared `.button` and `ui-*` rules. All four of Emotiona's pages import that file.
- Studio's code has 742 plain `<button>` tags. About 340 use the `.button` classes. About 160 use older classes such as `studio-preview-primary`. The other 240 or so are cells, tiles and similar controls that share no look.
- The older classes are not the same look. `.button` has a fixed height and keeps its label on one line. The older ones only have a minimum height, so a long label wraps.
- Eight small React parts exist in Studio's `stage-kit` folder, such as the confirm dialog and the toast. There is no React button, panel, field, menu, switch or chip.
- The approved [Mechanaria editor study](mockups/mechanaria-engine/15.html) uses Emotiona's design language with violet in place of mint.

This is step 3 of the family's order in the [Slotbench monorepo](slotbench-monorepo.md#why) plan.

## Decisions

1. Use an Nx monorepo with applications under `apps` and libraries under `libs`. Emotiona is the basis of the component library (user, Dec 24, 2026).
2. The library has a Storybook (user, Dec 24, 2026).
3. Match Emotiona's current look exactly first. Improvements come later (user, Dec 24, 2026).
4. Each component has a plain CSS file and keeps the `ui-*` class names. Colors and sizes are CSS variables. React wrappers have strict types (user, Dec 24, 2026).
5. Shared components change color theme by product, through a `data-theme` attribute (user, Dec 25, 2026).
6. CI stays short. A change to Scenaria must not run Emotiona's tests (user, Dec 24, 2026).
7. Start the library now, as its own small plan: colors and themes, about a dozen basic parts such as buttons, fields, tabs and menus, and Storybook. The editor's tree, dock, splitters and property rows live in a Mechanaria library. The editor's shell screens wait for this library's first slice (user, Dec 25, 2026).

## Design

Everything from here to the slices is proposed. Merging the plan approves it. A **part** is one shared component with its React code, CSS, stories and tests. The **shared styles** are the library's CSS files together. The **older classes** are Studio's `studio-preview-primary`, `-soft`, `-outline` and similar names.

### Layout

The library is `libs/shared/ui`. Its Nx project is `shared-ui`, its package name is `@slotbench/ui`, and it is private. The workspace file already covers that folder.

| Path in `libs/shared/ui` | Holds |
| --- | --- |
| `src/button/` | One part: `button.tsx`, `button.css`, `button.stories.tsx`, `button.test.tsx` and `index.ts`. Every part has a folder like this |
| `src/tokens.css` | Type, sizes, corners and spacing. The same for every product |
| `src/themes/emotiona.css` | Emotiona's colors, which are also what Storybook shows. The list of color names is beside it |
| `src/text.css` | The text classes, such as `ui-label` and `ui-heading` |
| `src/base.css` | The small reset and page defaults for products without Tailwind |
| `src/styles.css` | One ordered list that imports the sizes, the text classes and every part's CSS |
| `.storybook/` | Storybook's settings |

- **Each part has its own import path,** as in `@slotbench/ui/button`. The sign-in page and the offline verifier then never load code they do not use. One wildcard in the package file covers all parts, so adding a part edits no shared entry file.
- **The package ships its TypeScript source.** There is no build to run before Emotiona's. The only build is Storybook's.
- **React is supplied by the product.** The library allows version 19 and tests with the version Studio uses.
- **Parts take what the HTML element takes.** Attributes such as `type="password"` and `aria-invalid`, and refs, pass through. Some controls are another element: a link that looks like a button, a dialog's close button, or a chip that can be pressed. For those, a part also exports a typed function that returns its class names.

### Styles

- **A part never imports its own CSS.** Studio has rules such as `.sign-in-submit { height: 44px }` that beat `.button` only because they come later in the page. If a part brought its own CSS, the bundler would place it after Studio's, and those rules would lose. So a product imports the shared styles once, before its own. CSS layers would change the winner in the same way, so the library uses none.
- **The library never names a product's class.** Some shared rules sit in one list with Studio's own classes, such as `.ui-panel, .studio-preview-card, .sign-in-panel`. Each such rule is split. The library keeps its part and Studio keeps the rest.
- **Rules that only work inside Studio today keep their weight.** The segmented control's rules start with `.studio-preview`. The library drops that name and repeats its own class instead (`.ui-segmented.ui-segmented > button`). The rule then beats and loses to the same Studio rules as before. Studio's general rules for every `button`, `input` and `select` stay in Studio.
- **What stays in Studio:** the symbol, bucket, win and tour colors, the symbol sizes, and the styles that only Emotiona uses: tables, list rows, wells, bottom sheets, section strips, the older `ui-segments` group, the connection strip, swatches and progress bars. A style moves later if a second product needs it. The two tile colors do move, because the empty state's icon tile uses them.

**Products without Tailwind or Studio.** In Studio a part also gets values from Tailwind's reset and from Studio's general rules. For example, the segmented control's text weight comes from Studio's rule for every button. A part's own CSS must state every such value it needs. `base.css` holds only what belongs to the page: the reset, the background, the text defaults, the focus outline and the short color fade on buttons, which the sign-in page does not have. Emotiona does not import it. The library uses no Tailwind class.

### Themes

- **The library owns the list of color names. Each new product owns its values,** in a theme file in its own project. A color change in Mechanaria or Scenaria then never touches the library, and never runs Emotiona's tests (Decision 6). Each theme has a test that it defines exactly the names on the list.
- **A theme sets colors only.** Sizes, spacing and corners are the library's and are the same for every product. A screen may still set the height variable on one of its own areas, as the editor's inspector [does](#parts).
- **Colors that only one product uses are not theme names.** That product keeps them in a file beside its theme. The study has five: two each for Scenaria's and Emotiona's things, and a cream.
- **Emotiona's colors stay in the library.** They are the basis (Decision 1), and Storybook needs real colors to show. The library may not import a product, so it shows no other theme.
- **A product can show the shared stories in its own colors,** from a Storybook in its own project. That direction is allowed. Slice 1a does it for Mechanaria.
- A product imports its theme and sets `data-theme` on `<html>`. Dialogs open at the end of the page body, so the attribute has to sit above them. A page without it has no colors, and a test checks every page of Emotiona.
- Mechanaria's values come from the approved study. It has no value for four names, so this plan proposes them: `--color-warning-line` `#5a4030` (as in Emotiona), `--color-skeleton-sheen` `#2e2b42`, `--color-tile-top` `#1f1d2e` and `--color-tile-bottom` `#161522`.
- Each product loads the Inter font itself, as Emotiona does.

### Parts

| Part | Slice | Takes over from Emotiona |
| --- | --- | --- |
| Button, with an icon form | 1 | `.button` and its variants, on buttons and links |
| Field: any text-like input, number, select and text area | 2 | `.ui-field` |
| Toggle | 2 | `.ui-toggle` |
| Segmented | 2 | `stage-kit/segmented`, for choosing one value |
| Tabs | 2 | `stage-kit/segmented`, with its segmented look and the underlined look of the inspector's tabs |
| Panel | 2 | `.ui-panel` with header, body and footer |
| Chip | 2 | `.ui-chip` and `.ui-dot` |
| Menu | 3 | `.ui-menu`, `.ui-menu-item` and `.ui-key`, in a Radix popover as today |
| Dialog and ConfirmDialog | 3 | `.ui-dialog` and `stage-kit/confirm-dialog` |
| FieldError | 3 | `stage-kit/field-error`. ConfirmDialog shows it |
| Status and StatusRow | 4 | `stage-kit/status-row` |
| Toast | 4 | `stage-kit/toast`, without its undo helper for game drafts |
| EmptyState, ErrorState and Skeleton | 4 | The `stage-kit` parts of the same names |

- **Emotiona's measurements win over the study's** (Decision 3). The study is approved for its layout and colors, and it follows Emotiona's design language, but it draws some parts a pixel or two differently. Its inputs have 8px of side padding instead of 10px. Its chips have a 4px gap and 6px of padding instead of 5px and 7px. Its unselected segmented labels and tabs use the lighter text color, never wrap, and get no background on hover, where Emotiona's use the muted color, can wrap, and do. The library has one shape for each part, and it is Emotiona's. Those are the differences this plan accepts. Any other visible difference on an editor screen goes to the owner with the slice that builds the screen, as the [mockup rule](../../AGENTS.md#approved-mockups) says.
- **What the study needs and Emotiona lacks** comes from the study: a small button (24px, used about 45 times there), a red chip and an outlined chip. The chips keep Emotiona's shape. None of this changes Emotiona's look.
- **The editor's denser rows need no new part.** Heights follow one variable. The study's 28px inputs and icon buttons come from setting `--control-height: 28px` on the editor's inspector.
- **Studio's own behavior stays in Studio.** Examples are closing a dialog when the person presses Back, the tour's markers and undo from a toast. A thin Studio wrapper adds them. The hints on the stage rail and in Playtest stay as they are.
- **The study's key-value rows and thin scroll bars are not shared parts.** Emotiona has neither in that form, and each is a rule or two of CSS. They go in Mechanaria's own library with the editor-only parts.
- **Text styles stay classes.** A `<Label>` wrapper around one class name would add nothing.

### How sameness is proven

A trial moved the colors and the shared rules into a package in one block, in their old order. Every JavaScript file kept its size, and all stylesheets but the shared one were identical. In that one the rules and their order did not change. Two things did: where the variables are declared, and the fallback for browsers without `color-mix()`, which now show the full color instead of a tint. The trial also found that the two font variables must stay in Studio's Tailwind settings too.

The real change goes further. It splits the rules into one file for each part, so their order changes. The trial does not cover that, so Slice 6 brings three checks:

1. **The rules.** A script compares every rule in the built stylesheets before and after. The pull request explains each difference.
2. **The screens.** The tool from Slice 5 builds the old and new versions, opens the same list of screens in both, at desktop and phone widths, and compares the pixels. It runs by hand on one machine. Results go in the pull request, never into Git, and CI gets no slower.
3. **The parts.** One browser test shows every part twice, under Studio's styles and under `base.css` alone, and compares the styles the browser computes, with hover, focus, disabled and error states. It runs in Emotiona's existing browser shards. It also guards the other products from then on.

The editor will use the parts before Slice 6. So Slices 1 to 4 already make the third comparison by hand: each part in Storybook, under `base.css`, against the same control in a running Studio, in every state and at both widths. The pull request lists the results.

**Until Slice 6 there are two copies** of the shared rules. Slices 1 to 4 copy them into the library, and Studio keeps using its own. If Studio's copy changes in the meantime, Studio wins: Slice 6 compares the two and brings the library up to date before it deletes anything. Slice 7 does the same for the React code.

### Versions and CI

- **Slices 1 to 5 and 1a add no Emotiona version.** Nothing in Emotiona uses the library yet.
- **Slices 6 to 10 add one changelog entry each.** Members see no other change.
- **From Slice 6 on, the [version rule](slotbench-monorepo.md#version-rule) counts the library's `src` folder,** without its stories, tests and `base.css`. Everything outside `src` adds no version, so a Storybook update adds none. npm packages that ship count through Emotiona's own package list. The independent release build deletes what the rule leaves out, so it fails if Emotiona needs one of those files.
- **The cost:** a change to a part that Emotiona does not use still adds an entry to Emotiona's changelog. A list of only the parts Emotiona uses would avoid it. That list would need an edit with every new part, and the ordered style list brings in every part's CSS anyway. Slices 2 to 4 merge before the rule changes, so the first parts add none.
- **CI needs no new job.** The library is tagged `product:shared`, and CI's job for other projects checks it: format, lint, types, unit tests and Storybook's build, which took 11 seconds in a trial. The routing tests do need an edit. They run over the real workspace and expect, for example, that only Studio uses React. Slice 1 updates them.
- **From Slice 6 on, a library change also runs Emotiona's checks,** browser tests included, about 8 minutes. That is right for a part Emotiona shares.

### What the editor can use, and when

| After | The editor has |
| --- | --- |
| Slices 1 and 1a | Its colors, and the sizes, text styles, reset and buttons |
| Slice 2 | Fields, switches, segmented controls, tabs, panels and chips |
| Slice 3 | Menus and dialogs |
| Slice 4 | Toasts, status rows, and empty, error and loading states |

This plan removes only the wait for the library. The [engine plan's studio slice](mechanaria-engine.md#slice-15-studio-shell) also lists the engine's first round, Scenaria's move and an approved studio plan. That studio plan takes the slice over or replaces it, so it decides what the shell waits for and names the slices it needs from here. Nothing in the editor waits for Slices 5 to 10.

## Proposals the owner has not confirmed

Merging this plan approves these. Say so if one should change.

| Question | Proposal |
| --- | --- |
| Which parts come first? | The [parts table](#parts). It leaves out tables and list rows, which Emotiona's code uses only a few times, and property rows, which Decision 7 gives to Mechanaria. It has no tooltip: the study uses the browser's own hints, and Studio's two have behavior of their own |
| How far does Emotiona go? | All the way: styles, then its existing React parts, then its screens. Later improvements then reach every screen from one place. The cheaper choice is to stop after Slice 7. Emotiona would look the same and share its styles, and about 500 controls would keep plain class names. Slice 7 would then wait for the owner's test |
| Is Storybook published? | No. It runs locally and is built in CI. Publishing it later is a small step |
| The study and Emotiona differ by a pixel or two. Which wins? | Emotiona, for every part it has. The [small button and two chips](#parts) it lacks come from the study. A product's theme cannot change sizes. The editor will differ slightly from the study, and merging this plan accepts the [differences listed](#parts) |
| Where do product themes live? | Emotiona's in the library, every other product's in its own project |

### Left for later

- Any change to the look, such as one button height for the older buttons (Decision 3).
- Arrow-key movement in menus. Emotiona's menus do not have it today.
- A shared tooltip, once a product needs one.
- Scenaria's theme and its use of the library.
- The landing page, and the brand files that overlap between it and Emotiona.
- Editor-only parts, accounts, shared backend code, and publishing the package.

## What can start together

Slices 1 and 5 can start at once. The monorepo's Slice 6, which Slice 1 needs for its CI job, has merged. After Slice 1, Slices 1a, 2, 3 and 4 run side by side. None imports another's part. Slice 1a also waits for the engine's Slice 2, which sets up Mechanaria's CI job and library rules. Then Slices 6 to 10 run in order. They do not wait for 1a.

- **Slice 6 could start after Slice 1, and this plan makes it wait for 2, 3 and 4.** Each part's CSS then has one author, Emotiona's styles change once instead of four times, and the new parts add no Emotiona versions. The wait delays only Emotiona, never the editor.
- **Slices 8, 9 and 10 follow each other** because 8 writes the script and the comparison list the others use.
- **[Emotiona AI chat](emotiona-ai-chat.md)** is changing Studio now. Slices 1 to 5 edit none of its files. Slice 6 changes `styles.css`, which the unbuilt chat slices do not need to edit. Slice 7 changes import lines in many files, and the later one rebases. Slice 9 waits for the chat's Slice 13, which edits the same editor files. Slice 10 waits for its Slice 19, the last one that changes screens.
- **[Mechanaria engine](mechanaria-engine.md)** Slice 1 moves the package reader to `libs/shared` and edits the version rule, the package list and Studio's project file, as Slice 6 here does. Neither needs the other. The second to merge adds its folder beside the first. That slice also adds the lint rule for product boundaries. If it merges first, Slice 1 here applies the rule to this library. Otherwise it covers this library, as its text says. The test over Nx's project graph guards the boundary either way. Both plans edit the routing tests, and the later one rebases.

| Shared file | Who edits it |
| --- | --- |
| `src/styles.css` in the library | Slice 1 writes the order, with a marked place for each part. Slices 2 to 4 add their lines there |
| `tokens.css`, Emotiona's theme and the list of color names | Slice 1, with every name that Slices 2 to 4 need |
| `base.css` | Slice 1. A later slice adds a rule only if its part needs one |
| The library's `package.json` | Slice 1 adds the import paths and all tools. Slice 3 adds Radix |
| Studio's `styles.css` | Slices 6, 7 and 10 |
| `release-rule.json`, the package list and Studio's project file | Slice 6 |
| CI's routing tests in `scripts/ci` | Slices 1 and 6 |
| The style guide | Slices 6, 7 and 10, and several chat slices. The later one rebases |

Slices without a `Risk` line were judged to carry none of the named risks. Slices 1 to 4 and 1a add new files that no shipped code uses. Slice 1 changes what CI's routing tests expect, not the routes. Slice 5 adds a tool. Slices 7 to 10 change how screens are written, not what is stored, sent or allowed. Slice 6 changes the version rule, which the release build and CI share. Slices 8, 9 and 10 wait for the owner's test because each is the last change to its screens.

## Slices

### Slice 1: Library, colors and Button

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** slotbench-monorepo/6
- **Touches:** `libs/shared/ui/**`, `scripts/ci/**`, `AGENTS.md`, `README.md`, `pnpm-lock.yaml`

**Outcome** A product can import `@slotbench/ui`, bring its own theme and use a button that looks like Emotiona's.

The slice covers:

- The project with its [layout](#layout), strict TypeScript, lint, tests, the `product:shared` tag and an ignore file for Storybook's output. Tool versions match Studio's.
- The sizes, the text classes, `base.css`, Emotiona's theme and the [list of color names](#themes), with every color that Slices 2 to 4 need. Values are copied from Studio.
- Button: quiet, primary, secondary and danger, an icon form that requires a label, the small size from the study, and the class function for links.
- Storybook with telemetry off, and pages that show the colors, sizes and text styles.
- Tests for the library's rules: the theme defines exactly the listed names, no color is written outside a theme, every part's CSS is in the ordered list, no part imports CSS, and no Emotiona class name appears.
- CI's routing tests, brought up to date for a second project that uses React and TypeScript, with a new case: a change to the library alone runs only the job for other projects.
- `libs/shared/ui/AGENTS.md`, with its `CLAUDE.md`: how to add a part or a theme, and the [style rules](#styles). A row for the library in the root repository map.

**Verify** The rule tests fail when each rule is broken on purpose. Button's computed styles [match Studio's](#how-sameness-is-proven) in every state, as a button and as a link. Storybook runs in a local preview. The new routing case passes. This pull request itself runs every CI job, because it edits CI's tests. It adds no Emotiona version, and Emotiona's list of runtime packages does not change.

### Slice 1a: Mechanaria's theme

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 1, mechanaria-engine/2
- **Touches:** `libs/mechanaria/theme/**`, `libs/mechanaria/tools/**`, `libs/mechanaria/AGENTS.md`, `pnpm-lock.yaml`

**Outcome** Mechanaria has its colors, and every shared part can be seen in them.

The slice covers:

- A small library with the theme file, its test against the list of color names, and a separate file for the [five colors only Mechanaria uses](#themes). Mechanaria's table of libraries gets a `theme` kind, which may import shared libraries.
- A Storybook in that library that shows the shared stories in Mechanaria's colors.

**Verify** The theme test fails when a color is missing or unknown. The study's colors match value for value. Body text, muted text and button labels meet a 4.5 to 1 contrast on their backgrounds. A routing check shows that a color change here runs only Mechanaria's job.

### Slice 2: Fields, choices and panels

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 1
- **Touches:** `libs/shared/ui/src/**`

**Outcome** Field, Toggle, Segmented, Tabs, Panel and Chip are in the library.

The slice covers:

- The [parts](#parts) with their CSS, stories, tests and class functions. Segmented and Tabs keep today's arrow keys and accessibility roles.
- The segmented control's rules with [their weight kept](#styles).
- An option to pass extra attributes to each choice, which Studio's tour needs later.
- The red and the outlined chip from the study.

**Verify** The tests for the segmented control that exist in Studio pass against the library's version. Every copied rule is listed beside Studio's, with each split and each added value explained. Computed styles [match Studio's](#how-sameness-is-proven) for each part, including a password field and a chip that can be pressed.

### Slice 3: Menus and dialogs

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 1
- **Touches:** `libs/shared/ui/**`, `pnpm-lock.yaml`

**Outcome** Menu, Dialog, ConfirmDialog and FieldError are in the library.

The slice covers:

- Menu, Dialog and ConfirmDialog on the Radix packages and versions Studio already uses.
- An open state that the product controls, and extra attributes on a dialog and its backdrop. Studio needs both later, to close dialogs when the person presses Back.
- While a confirmation is pending, the person cannot dismiss it with Escape or Cancel. The product can still close it at any time. Closing it that way does not call the cancel handler, so Studio's Back keeps calling it exactly once.
- Dialogs that become a bottom sheet at phone width, as today.

**Verify** Tests cover opening, Escape, focus returning to the control that opened the part, a pending confirmation that ignores Escape, and one that the product closes with no extra call to the cancel handler. An open dialog takes the theme's colors. Computed styles [match Studio's](#how-sameness-is-proven).

### Slice 4: Status, messages and loading

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 1
- **Touches:** `libs/shared/ui/src/**`

**Outcome** Status, StatusRow, Toast, EmptyState, ErrorState and Skeleton are in the library.

The slice covers:

- The six parts, taken from `stage-kit`. The toast loses its link to game drafts and gets its own close icon.
- The toast's position without the offset above Studio's phone dock, which stays a Studio rule.
- Reduced motion, from the system setting and from the page attribute that Studio sets.

**Verify** Studio's tests for these parts pass against the library's versions. The toast's timer pauses on hover and focus. Computed styles [match Studio's](#how-sameness-is-proven).

### Slice 5: Screen comparison tool

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Touches:** `apps/emotiona/studio/e2e/compare/**`, `apps/emotiona/studio/project.json`, `apps/emotiona/AGENTS.md`

**Outcome** One command shows whether two versions of Emotiona look the same.

The slice covers:

- A command that takes two commits, builds both, opens the same screens with the same test data, and reports every screen whose pixels differ, with the pictures side by side in an ignored folder.
- The list of screens, at 1440px and 390px wide: Home, a new game, each stage with its inspector, Playtest, Accounts, sign-in, the verifier, the OpenRouter return page, one tour step, one menu and one confirm dialog.
- Animations stopped and times fixed, so that repeated runs agree.
- A text or control that each screen must show before its picture is taken. The command fails if a screen is not reached, or if a picture is missing on either side.
- The command in Emotiona's contributor instructions. CI does not run it.

**Verify** Comparing a commit with itself finds no difference, three times in a row. A change to the page's background color is reported on every screen, and a button in a stage's header that is 1px taller is reported on that stage. A screen with a wrong expected text, and a deleted picture, each make the command fail. No Emotiona version is added.

### Slice 6: Emotiona uses the shared styles

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 2, Slice 3, Slice 4, Slice 5
- **Risk:** shared protocol
- **Touches:** `apps/emotiona/studio/src/styles.css`, `apps/emotiona/studio/src/style-tokens.test.ts`, `apps/emotiona/studio/*.html`, `apps/emotiona/studio/e2e/**`, `apps/emotiona/studio/package.json`, `apps/emotiona/studio/project.json`, `apps/emotiona/release-rule.json`, `apps/emotiona/runtime-packages.json`, `scripts/release/**`, `scripts/ci/**`, `libs/shared/ui/**`, `docs/emotiona/studio-design/style-guide.md`, `pnpm-lock.yaml`

**Outcome** Emotiona's colors and shared styles come from the library, and its own copies are gone. Every screen looks the same.

**Changes for members** None that they can see, apart from one changelog entry. In browsers too old for `color-mix()`, some tinted fills show the full color.

The slice covers:

- A comparison of Studio's current rules with the library's copies, which are [brought up to date](#how-sameness-is-proven) first.
- Studio's `styles.css` importing the shared styles and Emotiona's theme right after Tailwind. The copied rules are deleted. What [stays in Studio](#styles) stays there, including the older classes and the font variables. So do all rules for the inspector's underlined tabs, because Studio's code still uses their old class until Slice 7.
- `data-theme="emotiona"` on the four pages and the browser tests' own pages, with a test that finds a page without it.
- The [version rule, the package list](#versions-and-ci) and the library's sources as inputs of Studio's cached checks. A routing test: a library change now runs Emotiona's checks too.
- The browser test that shows every part [under both sets of styles](#how-sameness-is-proven).
- The style guide, which now names the library as the source of colors, sizes and shared parts.

**Verify** The three [checks](#how-sameness-is-proven) pass, with each remaining difference explained. Compiled JavaScript differs only in file names. The independent release build matches. A test change to a story or to the library's `package.json` adds no version, and one to `button.css` adds one. The owner opens Home, each stage, a dialog, a menu, sign-in and the verifier in a preview, on desktop and phone.

To undo, revert the pull request. The library stays, and Emotiona has its own copy again.

### Slice 7: Emotiona uses the shared versions of its own parts

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 6
- **Touches:** `apps/emotiona/studio/src/**`, `apps/emotiona/studio/e2e/**`, `libs/shared/ui/src/**`, `docs/emotiona/studio-design/style-guide.md`

**Outcome** The eight parts in `stage-kit` that now live in the library are deleted, and Studio imports the shared ones.

The slice covers:

- Segmented controls and tabs, the confirm dialog, status rows, the toast, field errors, and the empty, error and loading states. About 70 files change, most of them by one import line.
- Any change made to those files in Studio since they were copied, brought into the library first.
- Thin Studio wrappers only where Studio adds behavior: closing on Back for the confirm dialog, and undo for the toast.
- The inspector's underlined tabs. Studio's wrapper passes the old class name along with the library's. So the rules that use it for layout keep working: the space around the tabs, the panel below, and the exception on Optimize's phone screen. Only the rules for the tabs' own look are deleted.

**Verify** Studio's unit tests and browser tests pass, with changes only to import paths. The Back test for a pending confirmation passes unchanged. The screen comparison finds no difference. The sign-in page and the verifier load no new code.

To undo, revert the pull request.

### Slice 8: Screens the chat work leaves alone

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 7
- **Touches:** `apps/emotiona/studio/src/accounts/**`, `apps/emotiona/studio/src/analysis/**`, `apps/emotiona/studio/src/auth/**`, `apps/emotiona/studio/src/export/**`, `apps/emotiona/studio/src/library/**`, `apps/emotiona/studio/src/optimize/**`, `apps/emotiona/studio/src/playtest/**`, `apps/emotiona/studio/src/release-history/**`, `apps/emotiona/studio/src/round-player/**`, `apps/emotiona/studio/src/runs/**`, `apps/emotiona/studio/src/showcase/**`, `apps/emotiona/studio/src/tour/**`, `apps/emotiona/studio/src/verifier/**`, `apps/emotiona/studio/src/*.tsx`, `apps/emotiona/studio/e2e/**`, `libs/shared/ui/src/**`

**Outcome** Analysis, Export, Optimize, Playtest, accounts, the tour, sign-in and the verifier are built from the shared parts.

The slice covers:

- About 180 buttons, and the panels, fields, chips, menus and switches on those screens. A script changes the plain cases, and the rest are changed by hand. The script is not kept after Slice 10.
- Links, dialog buttons and pressable chips, through the [class functions](#layout).
- A `wrap` option on Button for the older buttons, which keeps their minimum height and lets a long label wrap. They look as they do now (Decision 3).
- No change to cells, tiles and other custom controls. They stay plain `<button>` tags.
- Two pull requests if it grows far beyond 800 changed lines.

**Verify** Where a control already used `.button`, the page's HTML is the same before and after, apart from the order of class names. Where it used an older class, the screen comparison shows no difference. The browser tests for these screens pass. The screen list gains any screen here that it lacked. The owner opens Analysis, Export, Playtest, sign-in and the verifier in a preview, on desktop and phone.

To undo, revert the pull request.

### Slice 9: Game editor screens

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 8, emotiona-ai-chat/13
- **Touches:** `apps/emotiona/studio/src/editor/**`, `apps/emotiona/studio/e2e/**`, `libs/shared/ui/src/**`

**Outcome** The Game and Features screens are built from the shared parts.

The slice covers about 130 buttons, and the panels, fields and switches in the editor, in the same way as Slice 8. It has the most older buttons.

**Verify** As in Slice 8, for the editor's screens. Undo and redo still work after an edit made with a shared field and a shared switch. The owner edits a symbol, a reel and a feature in a preview, on desktop and phone.

To undo, revert the pull request.

### Slice 10: Remaining screens and cleanup

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 9, emotiona-ai-chat/19
- **Touches:** `apps/emotiona/studio/src/**`, `apps/emotiona/studio/e2e/**`, `apps/emotiona/studio/eslint.config.mjs`, `libs/shared/ui/src/**`, `docs/emotiona/studio-design/style-guide.md`

**Outcome** Every shared control in Emotiona comes from the library, and the older classes are gone.

The slice covers:

- About 180 buttons and the other shared parts in the shell, Home, Targets, Generation, the chat and the rest of `stage-kit`.
- Deleting the older classes and the rules that name them.
- A lint rule that rejects a shared part's class name, such as `button` or `ui-panel`, in Studio's React code. Text classes stay allowed. Studio's CSS may still place a shared part by its class.

**Verify** The screen comparison finds no difference on the full list. A search finds no older class. The lint rule fails on a `<button className="button">` added on purpose. The full browser suite passes in CI. The owner tests the main path in a preview, on desktop and phone: Home, a new game, edit, generate, export, and one chat message.

To undo, revert the pull request.

## Considered and set aside

- **The editor making its own parts and sharing them later, or the editor's plan creating the library.** The owner chose a separate small plan (Decision 7).
- **Building libraries before Emotiona moved into the monorepo.** The move has merged.
- **Tailwind classes with shadcn, or CSS Modules.** Both would rewrite Emotiona's styles and make an exact match hard to prove (Decision 4).
- **Moving Emotiona's styles in Slice 1.** There would never be two copies. But the editor would wait for a change to every Emotiona screen and for the owner's test of it.
- **Copying all shared styles in Slice 1, before the parts.** It would let Slice 6 start sooner. It would also add several hundred lines to the one slice the editor waits for, and separate each part from its CSS.
- **Every product's theme in the library.** Storybook could then show them all in one place. But a color change for Mechanaria or Scenaria would run Emotiona's tests, against Decision 6.
- **Moving every `ui-*` style.** Styles that only Emotiona uses would fill the library with things no other product asked for.
- **Committed reference pictures or a picture test in CI.** Pictures differ between machines, and CI would slow down.

## Risks

- **A rule wins that used to lose.** Splitting the shared rules changes their order. The rule comparison, the screen comparison and the parts test look for this in different ways, and the owner tests before the merge.
- **A state is missed because no compared screen shows it.** The parts test covers hover, focus, disabled and error states. Slice 6 can be reverted in one step.
- **The two copies drift.** This lasts from Slice 1 to Slice 6 for styles, and to Slice 7 for React code. Both slices compare before they delete.
- **Parts built for Emotiona do not fit the editor.** Slice 1a shows them in Mechanaria's colors before any editor screen exists. A part can gain an option without changing Emotiona's look.
- **Slices 8 to 10 bring members nothing they can see.** They are last, nothing waits for them, and the owner can stop after Slice 7.
- **A chat slice adds plain class names after its area has moved.** Slice 10 converts what is left, and its lint rule stops new ones.
