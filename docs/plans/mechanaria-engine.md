# Mechanaria engine

**Status:** active

Proposed on Dec 25, 2026 from a design discussion with the owner. Merging this plan authorizes Slices 1 to 14, with the merge policies below. Slice 15 is replaced by the [Mechanaria studio](mechanaria-studio.md) plan. None merges before Slice 6 of the [Slotbench monorepo](slotbench-monorepo.md) plan merges, so paths below are the ones after that move. Some may be built ahead of it, as [What can start together](#what-can-start-together) says. No slice authorizes a deployment, a server or repository setting, or a change in Scenaria's repository. Revised on Dec 25, 2026, before any slice started: Decisions 34 and 35, and the library [layout](#layout) that follows from them. Merging the revision approves that layout.

[Planning index](../plans.md) · [Decisions](#decisions) · [Design](#design) · [Layout](#layout) · [Demo package](#the-demo-package) · [Proposals](#proposals-the-owner-has-not-confirmed) · [Left for later](#left-for-later-plans) · [Slices](#slices) · [Set aside](#considered-and-set-aside) · [Risks](#risks)

**Goal** Mechanaria, the slot game engine of the Slotbench family, plays one real round from end to end. A play-money backend picks and settles a round from an Emotiona package. A frontend walks the recorded round with a reel set, a win display and bet controls, all in placeholder art and sound. The game is a hand-written document, and every module describes itself as data, so the editor can later be a layer on top.

**This plan is also the record of the architecture.** Later Mechanaria plans (the studio, more modules, operators) cite the decisions below instead of deciding them again.

## Why

Slotbench has a tool that makes game math (Emotiona) and a tool that makes game art (Scenaria). Nothing yet turns the two into a game someone can play. Mechanaria is that engine. The owner named three priorities for it: parts that can be reused, a model people can hold in their heads, and a visual editor.

The first milestone has no editor. It proves the engine's shape on one small real game first, because the editor can only show what the engine already describes as data.

Read in the code on Dec 25, 2026:

- No Mechanaria code exists. The workspace has no `zod` or `pixi.js` package.
- The package reader exists. `@emotiona/consumer` is private, has no dependencies, and offers `verifyArchive`, `PoolSampler` (exact sampling that matches the Rust side) and a round player. Its README shows server use. Emotiona's Studio imports it in 15 files of its offline verifier, so two products need it.
- An export package is a `.tar` with a manifest, a weighted pool of precomputed rounds, and one complete list of events for each round. A seeded round can hold `round-started`, `spin-started`, `drawn`, `grid-revealed`, `cells-revealed`, `grid-transformed`, `variable-set`, `win-rules-evaluated`, `award-applied`, `feature-entered`, `feature-exited` and `round-completed`. There is no event for a pick bonus.
- A plain Lines game (evaluator 1) records no win evaluation. Its `award-applied` holds a line id and an amount, and nothing says which cells won. A game with win rules (evaluator 4 and later) also records `win-rules-evaluated`, which lists each win with its cells, symbol, line and amount.
- Twelve archives are committed as test data. None is Pocket Lines. They hold small test games, and the largest is 31 KiB. Pocket Lines exists as a Studio starting point. It is a plain Lines game, and its game JSON is committed in `natural-base-lines.json` among the contract fixtures.
- Scenaria lives in its own repository, `octadecimal/scenaria`. At commit `8fa7efc` its scene document has `schemaVersion: 1` and one layout, `landscape`. A scene must hold exactly one background, one frame and one reels element, and at least one prop with artwork, glow and shadow. It has no text element and no notion of several scenes. Its drawing code accepts only three provisional symbols (`sun`, `moon`, `star`). Image bytes are not part of the document.
- Scenaria's renderer (PixiJS 8.24.0) redraws the whole picture on every call from raw image bytes. It is built for editing: cropping, comparing and picking. It keeps no display objects that a module could move.

## Decisions

1. Mechanaria is two apps, a backend and a frontend, and its concepts apply to both. Its layers are systems, modules and orchestrations (user, Dec 25, 2026).
2. Neither an entity-component system nor class inheritance is the organizing idea. A game is a document that lists modules, their settings and orchestrations. A module may use any technique inside (user, Dec 25, 2026).
3. Orchestrations are data, not code. A module has triggers (what it can be told to do), events (what it announces) and an API (direct reads). An orchestration uses actions to call triggers, wait for events, wait for a time and branch (user, Dec 25, 2026).
4. A game model stores the running state (user, Dec 25, 2026).
5. Modules never call each other. Orchestrations and the model connect them (user, Dec 25, 2026).
6. A text form of orchestrations is kept as a later option. It is not built now (user, Dec 25, 2026).
7. Modules can be grouped. A group is sealed: only what it exposes can be reached, and one click exposes a child's trigger, a child's event or a whole child. From outside a group looks like a module. The game is the top group, and groups are library items (user, Dec 25, 2026).
8. The engine walks the recorded round and runs the game's orchestration for each event type. An orchestration may read ahead and may claim the events that follow. A missing orchestration is an editor error. Orchestrations also start from outside the round: a spin press, a group's trigger, a disconnect (user, Dec 25, 2026).
9. There are two graphs, the scene graph and the module graph. Modules reference and control scene elements, and declare what they need. This replaced a list of "roles" between modules and scenes, which the owner rejected because it would grow without limit (user, Dec 25, 2026).
10. Layering and depth differ between games (user, Dec 25, 2026).
11. A "template" is ready-made placeholder content that comes with a module, so something is visible and audible when the module is first added. It does not mean a swappable implementation (user, Dec 25, 2026).
12. Principle: sensible defaults, advanced control where the user wants it, and advanced wiring never required unless needed (user, Dec 25, 2026).
13. Every controlled element is its own reference. Each defaults to the named part under the module's root reference (user, Dec 25, 2026; the owner asked for explicit references together with Decision 12, the combination was stated back and stood).
14. One shared TypeScript core serves both apps: the module contract, the orchestration runtime, the model store and the game document. The backend is TypeScript now. A Rust port may come later, so whatever crosses between the apps is plain JSON with schemas (user, Dec 25, 2026).
15. Mechanaria's studio assembles a game: the module graph, orchestrations and structural scene edits. Scenaria creates and redesigns art (user, Dec 25, 2026).
16. Several scenes can be on screen at once, so that a transition can show both (user, Dec 25, 2026).
17. Scenes belong to the scene graph only. Modules are independent of scenes, and one module may be orchestrated across several. The stage is the ordered list of scenes on screen. Scene order is depth between scenes, and tree order is depth within one (user, Dec 25, 2026).
18. A game holds a link to a pinned version of a library group, with overrides of settings, references and single orchestrations. Updating is deliberate. Detaching makes a private copy. Code modules are pinned by version, and template art is copied into the scene (user, Dec 25, 2026).
19. The backend starts with play money in the shape of real money. It must keep a path to operators' third-party platforms and wallets, which will become a requirement (user, Dec 25, 2026).
20. Actions are structured blocks everywhere in the first version: one way in, one way out. The top-level shape is not authored. It is derived from the engine's lifecycle (loading, idle, waiting, presenting) and the math's modes, and shown as a generated mode map. A graph block may be added later if a real game needs it (user, Dec 25, 2026).
21. Principle: the math drives the game and is the source of truth (user, Dec 25, 2026).
22. Systems expose triggers and events like modules. On the frontend they are stage, assets, audio, input, network and clock. On the backend they are HTTP, storage, random and clock. The engine provides one of each, always present, swapped only for tests and platforms (user, Dec 25, 2026).
23. Every sound is defined once, in a sound bank. A sound is attached by a module reference, an orchestration action, or a scene's "plays while on stage" list. A module's template brings placeholder sounds, which are copied into the bank and wired when the module is added (user, Dec 25, 2026).
24. The first milestone is one real round, end to end, in placeholders, with no editor. Emotiona's Pocket Lines package supplies the rounds. A play-money backend picks and settles a round. The frontend walks the recorded round with a reel set, a win display and bet controls. The game document is hand-written. Modules describe themselves as data, so the editor can later be a layer on top (user, Dec 25, 2026).
25. Ten rules, confirmed together (user, Dec 25, 2026):
    - (a) Modules read and subscribe to the model. Only actions and the engine write to it. Conditions read only the model and what started the orchestration: its event, the events it claimed, and the items of the loops around it. They never ask a module.
    - (b) Settled values and shown values are kept apart and must be equal at the end of a round.
    - (c) Every module can draw itself from the model without animating, and every trigger can be cancelled that way. This serves skip, turbo, reconnecting and scrubbing.
    - (d) Every trigger names the event that means it finished.
    - (e) The scene owns depth and rest position. Modules never set depth.
    - (f) Adding a module creates its default orchestrations.
    - (g) Backend flows ship locked. Their settings are open, and their structure is for engineers.
    - (h) What crosses between the apps is plain JSON with schemas (also Decision 14).
    - (i) Anything shown with game meaning must be recorded by the math.
    - (j) The wallet has debit, credit and rollback with ids that are safe to retry. A round is a stored sequence, and records are append-only.
26. Principle: Scenaria is the visual source of truth, applied where it makes most sense (user, Dec 25, 2026).
27. Scene edits made in Mechanaria's studio are Scenaria edits: Scenaria's commands, project and revision history. The game document links to pinned scenes and holds no copy of the visuals (user, Dec 25, 2026).
28. A scene has one tree and several layouts, one for each screen shape. References hold across layouts. Depth order is shared by all layouts of a scene (user, Dec 25, 2026).
29. Loading: a publish step derives a load plan in tiers from the documents (loading screen, first spin, background by likelihood, on demand), with an override for each scene. The plan is only an optimization. Time to first spin is extremely important and is a measured budget. A path to progressive loading with levels of detail must stay open: modules reference elements and bank sounds, never files, and the asset format reserves quality levels (user, Dec 25, 2026).
30. Text: Scenaria owns how text looks. The game document owns the words, as a text table for each language. The engine formats numbers and money from the session's language and currency (user, Dec 25, 2026).
31. Modules are small and single-purpose, and ship assembled as library groups. The first library has the frontend modules Reels, Symbols, Win highlight, Counter, Button and Label, in the groups Reel set (Reels and Symbols), Win presentation (Win highlight and Counter) and HUD. It has the backend modules Session, Wallet, Round picker and Round store, in the group Play money operator (user, Dec 25, 2026).
32. Orchestrations are shared by default and owned by the game or a group. A mode may add its own before or after the shared one, change settings for that mode, and as a last resort replace one. Answers to one event run in three phases (before, main, after), together within a phase, and the engine waits for all of them before the next event (user, Dec 25, 2026).
33. The editor uses study `studio-shell@1`, layout A "Stacked rail": modules over scenes in one left rail, the preview in the centre, the inspector on the right, and a dock below for the round, the orchestration and the sound bank (user, Dec 25, 2026, in the mockup review).
34. The demo package is Pocket Lines' symbols, reels, lines and awards with one line win rule added. Where Decision 24 says "Pocket Lines package", it means this one (user, Dec 25, 2026, choosing this plan's recommendation over the plain package).
35. A module is its own self-contained Nx library. There is one library for each module and one for each library group. The systems stay together, as one library for each side (user, Dec 25, 2026).

## Design

Everything from here to the slices is proposed. Merging the plan approves it.

### Words

- **Game document:** what the game is. It is the file people edit. **Game model:** what is happening now, at run time.
- **Descriptor:** the data a module publishes about itself: settings, triggers, events, reads, references, model fields and default orchestrations.
- **Recorded round:** one round's list of events from the math package, exactly as the math wrote it.
- **Reference:** a named link from a module to one scene element or one sound.
- **Snap:** draw from the model at once, with no animation (Decision 25c).
- **Client** and **server:** this plan's names for the frontend app and the backend app.

### What the milestone needs first

The monorepo plan lists the family's order: finish Emotiona's work, the monorepo, a shared interface library with Storybook, Scenaria's move, one accounts service, then Mechanaria. The owner has now asked for Mechanaria's first plan.

- **Needed:** the monorepo through its Slice 6. That gives the `apps/<product>` and `libs/<product>` layout, the base TypeScript settings, CI that runs only what a change affects, and the product boundary test. Slices 7 and 8 of that plan are not needed.
- **Not needed:** the shared interface library, because the client is one canvas and the milestone has no editor. Scenaria's move, because the milestone reads a fixture scene. The accounts service, because play-money sessions are anonymous.

### Layout

Decision 35 gives each module its own library. The owner then asked whether a module's folder should hold a frontend and a backend folder inside, because that is easier to reason about and less scattered. Decision 35 is settled. The folders below are proposed from the owner's question.

| Path | Nx project | Holds |
| --- | --- | --- |
| `libs/shared/emotiona-consumer` | `emotiona-consumer` | The package reader, moved from `libs/emotiona/consumer` in Slice 1 |
| `libs/mechanaria/engine/core` | `mechanaria-engine-core` | Module contract, game document, model store, orchestration runtime, round walk and wire messages. Also each system's contract: its descriptor, the interface a module sees and a stand-in for tests. It uses no browser or Node API, so both apps run it |
| `libs/mechanaria/engine/frontend` | `mechanaria-engine-frontend` | The frontend systems, the scene reader and the stage |
| `libs/mechanaria/engine/backend` | `mechanaria-engine-backend` | The backend systems |
| `libs/mechanaria/modules/<name>/<side>` | `mechanaria-<name>-<side>` | One module. The side is `frontend` or `backend` |
| `libs/mechanaria/groups/<name>/<side>` | `mechanaria-<name>-<side>` | One library group as data, with tests that run it with its modules |
| `libs/mechanaria/games/pocket-lines` | `mechanaria-pocket-lines` | The demo game as data: its game document, math package, math facts, fixture scene, placeholder art and sound bank |
| `libs/mechanaria/tools` | `mechanaria-tools` | The shared lint, TypeScript and test settings, the command that makes a library, and the layout test. It is a workspace package, so the packages its settings name resolve, and a change to it re-runs every Mechanaria library and nothing of Emotiona's |
| `apps/mechanaria/client` | `mechanaria-client` | The frontend app: a page that runs a game, and a workbench page |
| `apps/mechanaria/server` | `mechanaria-server` | The backend app: one Node process |

- **The rule.** Each side folder is its own Nx library. A module or group folder is never one library that holds both sides, so client code can never import server code.
- **Two halves are two modules.** A frontend half and a backend half may share a name and a folder. They never call each other, so Decision 5 holds across sides. They meet only through wire messages and, where they have one, a `shared` library of plain data in the same folder. The game document keeps its two graphs.
- **One child for now.** No module in this milestone has two sides. Reels, Symbols, Win highlight, Counter, Button and Label have only `frontend`. Session, Wallet, Round picker and Round store have only `backend`. Reel set, Win presentation and HUD are frontend groups, and Play money operator is a backend group. No `shared` library is made. The level is kept so that a path always says which side its code runs on, and a second half can be added later without moving the first.
- **Systems stay together,** one library for each side (Decision 35). They can be split later without touching a module, because a module sees only their contracts in the core. Inside one of these libraries, nothing walls one system off from another. Each engine library gives every system its own import path, through one wildcard pattern in its package file, written by the slice that creates the library. A slice that adds a system adds a folder and edits no shared entry file.
- **Inside a module library:** its descriptor as plain JSON, its code, its tests against the stand-in systems, and its template content. That content is placeholder sounds for now, and the place for placeholder scene pieces stays reserved.
- **Versions.** Each module and group library has its own name and version, in its package file and in its descriptor or group data. All start at `0.1.0`. A link in a game document or in a group names a library and one exact version (Decision 18), and loading fails when the registered library differs (Slice 6). Nothing raises a version in this milestone, so for now a pin proves only that the document and the code name the same library.
- **Registering.** Each app has one registry file that lists the module and group libraries of its side. The engine resolves a document's links against it, and the workbench lists it. So no module imports another, and no engine library imports a module. A slice that adds a library adds its line there.
- The systems and modules live in libraries, not in the apps, so the studio can later run the same engine inside its preview. The name `studio` is kept for that editor. All code follows the workspace's strict TypeScript settings. Outside input is checked at each trust boundary: HTTP requests, the game document, the scene, the package and the journal. New packages are `zod` 4.6.7 and `pixi.js` 8.24.0, the versions Scenaria pins, so its contract and drawing code can be shared later without an upgrade. `@nx/eslint-plugin`, at the workspace's Nx version and for development only, is needed by Slices 1 and 2. They are built one after the other, and the first one adds it. The client uses no interface framework.

**Boundaries.** Every library carries `product:mechanaria`, one side tag and one type tag. Nx's module boundary lint rule checks each import against this table. It replaces the custom import check this plan first had. Every library also uses the tools in its settings files, and the tools import no library.

| Library | Tags | May import |
| --- | --- | --- |
| Engine core | `type:core`, `side:shared` | No other library |
| Engine side library | `type:systems`, its side | The core |
| Module | `type:module`, its side | The core, and a `product:shared` library such as the package reader |
| Group | `type:group`, its side | The core and modules |
| Game | `type:game`, `side:shared` | The core |
| App | `type:app`, its side | Every library above it in this table, and `product:shared` libraries |
| Tools | `type:tools`, `side:shared` | No other library |

- A frontend library never imports a backend one, or the reverse. Either may import a `side:shared` one. A module imports no module, no group and no engine side library. It reaches systems only through their contracts in the core (Decision 5). Only the engine frontend library may import `pixi.js`.
- **Two things tags cannot say.** The reader must not reach players, so a lint setting bans it from frontend files, except test files. A module's `shared` library should be imported by its own two halves only, and the plan that adds the first one adds that check.
- **The layout test** reads Nx's project graph. It fails when a library's name or tags disagree with its folder, when the name or version in its package file disagrees with its descriptor or group data, or when it does not use the shared settings. Without it, a library with a missing tag would escape the table. The `mechanaria` job runs it every time.
- **Making a library.** Seven slices add about twenty small libraries, some of them at the same time. Slice 2 adds one command that writes a library's files from its type, name and side. It is a plain script. An Nx generator would bring another package for a handful of short files. Slice 2 also adds the pnpm entries `apps/mechanaria/*`, `libs/mechanaria/engine/*`, `libs/mechanaria/modules/*/*`, `libs/mechanaria/groups/*/*`, `libs/mechanaria/games/*` and `libs/mechanaria/tools`. Nx finds each project by its `project.json` at any depth. Later slices do not edit the workspace file, but each new library adds its own entry to `pnpm-lock.yaml`.

### The reader and the product boundary

The monorepo plan lets a product use its own libraries and shared ones, never another product's. Mechanaria's server must verify and sample Emotiona packages, and the reader is an Emotiona library.

- **Slice 1 moves the reader to `libs/shared/emotiona-consumer`** and tags it `product:shared`. Two products now use it, and the monorepo plan puts such code in `libs/shared`. The npm name `@emotiona/consumer` and the Nx project name stay, so imports by package name do not change. Two Studio browser specs and Studio's project file name the folder, and they follow it.
- **Versions.** The move counts once as an Emotiona version, because it deletes files under `libs/emotiona`. Slice 1 extends `apps/emotiona/release-rule.json` to the new folder, as the monorepo plan's risks require, so a later change to the reader still counts. No other slice here creates an Emotiona version.
- **CI.** A change to the reader runs Emotiona's checks and Mechanaria's. A change under `apps/mechanaria` or `libs/mechanaria` runs only the `mechanaria` job.
- **Only the server reads packages.** The core takes "math facts" as plain data: math identity, symbols, grid size, modes and the event kinds that occur. The client receives one recorded round at a time over the wire. The Round picker derives the math facts, and a committed copy in the game's library serves the frontend's game check, which cannot import the picker.

### The demo package

Decision 34 settles which package the demo uses. This is why.

- **Plain Pocket Lines falls short.** As Studio exports it, Pocket Lines is a plain Lines game. As "Why" notes, its rounds do not record which cells won. The client could mark them only by working the wins out again from the game definition, which Decisions 21 and 25i rule out.
- **The package.** Pocket Lines' symbols, reels, lines and awards with one line win rule added, which makes it an evaluator 4 game. Its rounds record `win-rules-evaluated`. It requires no extra capability, and every later game with features records wins the same way. Slice 4 proves that it pays exactly what plain Pocket Lines pays for every stop combination. Nothing Emotiona ships changes.
- **Not taken.** The plain package, with only the paid line drawn from line shapes sent as math facts. It works, but the Win presentation would then rest on a record no later game uses. Changing what the plain Lines evaluator records would change a shipped product and is outside this plan.

### Scenes and rendering

Decision 26 makes Scenaria's scene document the one home of how the game looks at rest. Motion and timing are Mechanaria's.

- **A fixture scene.** The milestone reads one scene, hand-written in Scenaria's format as it stood at commit `8fa7efc`. The Scenaria app is not in the loop. The game document links to it by scene id and revision id and holds no copy (Decision 27).
- **A narrow reader.** `mechanaria-engine-frontend` reads exactly `schemaVersion: 1` and refuses anything else. It is not a second scene format. Copying Scenaria's contract into this repository would give the format two homes while Scenaria is still being built.
- **Checked by hand, once.** The builder of Slice 8 validates the fixture with Scenaria's own schema at that commit and renders a reference picture with Scenaria's renderer. Both steps are written down beside the fixture. Nothing checks this again automatically until Scenaria moves in.
- **The cost later.** When Scenaria moves into this repository, its scene contract becomes a shared library and the narrow reader is deleted. The code that turns a document into sprites at rest should become shared then too, so two renderers cannot disagree.
- **Mechanaria's own stage.** The stage system builds a tree of PixiJS display objects from the document and keeps it, so modules can move things relative to rest. Scenaria's renderer cannot do this, as "Why" notes. What Decision 26 requires is that, at rest, Mechanaria shows the same picture as Scenaria for the same document. Slice 8 tests that against the reference picture.
- **Three looks drawn by code.** Scenaria's format has no symbol art and no text element today. So in this milestone the symbols, the text and the outline around winning cells are drawn by code. Each module lists such looks in its descriptor, and the game check reports them as warnings. They end when Scenaria's own plans add symbol art and a text element.
- **Nothing is added to Scenaria's format here.** Sounds that play while a scene is on stage, and the starting stage order, live in the game document, keyed by scene.
- **Assets.** An asset manifest maps each image and sound id to a file. Every record has a list of quality levels with one entry (Decision 29). Modules name elements and bank sounds, never files.

### Documents and schemas

- **The source** is TypeScript, as Zod schemas in `mechanaria-engine-core`. Each schema is also committed as a JSON Schema file, and a test fails when a committed file is out of date.
- **Samples are part of the contract.** Valid and invalid sample documents sit beside the schemas, each invalid one with its reason. Rules that a JSON Schema cannot express are numbered in a short document and each has a sample. A Rust port must pass the same samples.
- **The game document** is one JSON file with a version number. It holds the links (the math identity and the pinned scenes), a frontend graph and a backend graph, the sound bank, the per-scene attachments, the text table and the model fields the game declares. Each app reads the file and uses its own graph.
- **A graph** is a top group. Its children are modules, or links to a library group at a pinned version with overrides of settings, references and single orchestrations (Decision 18).
- **An orchestration** names what starts it, its phase (before, main or after) and its blocks, or says "answer with nothing". The blocks are: call a trigger, wait for an event, wait for a time, set a model field, run a named orchestration, sequence, together, if, for each, and first-of, which cancels the branches that lose.
- **A descriptor** is plain JSON, kept in its module's library apart from the code. A test serializes every descriptor and reads it back unchanged. The studio's inspectors, pickers and mode map (Decision 33) will be generated from this data.
- **Wire messages** are a session start, a spin request, a round answer and errors. Money is a string of digits in whole minor units, with a currency code. Slice 3 also names the model fields the engine itself declares, such as the lifecycle, the rules, the bet, the balance and the win.

### One round, money and storage

1. The client starts a session, or resumes one by sending the session id it kept. The server answers with the session id, the balance, the currency, the language, the rules (bet levels, minimum spin time, and whether autoplay and turbo are allowed) and the last round with its request id, if there is one.
2. The player presses spin. The client sends the bet and a new request id. Sending the same id again returns the same round.
3. The server opens a round, debits the wallet, picks a round from the package, credits the win, closes the round and answers with the recorded events, the bet and the new balance.
4. The client writes the answer into the model as settled values and walks the events. Each event runs the orchestrations that answer it, and the shown values catch up.
5. At the end, shown equals settled (Decision 25b), and the client returns to idle.

- **Sessions.** The session id is a long random value, sent in each message and kept by the client in the tab's session storage. No cookie is used, so the client can later sit inside the studio's preview or an operator's page.
- **Resuming.** The client keeps a spin's request id until the round's answer arrives. After a reload or a lost connection it always begins with a session start. If the last round carries the kept request id, the spin reached the server, and the client snaps to that round's end. If it does not, the spin never happened, and the client returns to idle. A round the server has not closed yet is answered as pending, and the client asks again. The server settles alone: a round closes after its credit, whether or not the client showed it.
- **Amounts.** Events cross the wire exactly as recorded, in millionths of the wager. One function in the core turns a recorded amount into minor units: the amount times the bet, divided by the wager. Both apps use it, and the model holds minor units only. The server refuses, at start, any bet level that leaves a fraction for any amount in any event of any round.
- **Round steps.** A round goes opened, debited, picked, credited, closed. It closes in one of three ways. *Settled* is the full path, and a win of zero is still credited, so every settled round has the same steps. *Refused* means the wallet refused the debit: the round closes with no pick. *Voided* means the pick failed after a debit: the debit is rolled back and the round closes with no credit. The opened record holds the session, the request id, the bet and a round id. The ids of the debit, the credit and the rollback are derived from the round id, so a repeat always reuses them.
- **Timeouts and recovery.** A debit whose result is unknown is sent again with the same id. So is a credit, until it succeeds. A credit is never rolled back, because the round is already picked. At start the server finds every round that is not closed and continues it from its last recorded step. If the wallet cannot be reached, the server still starts, keeps trying, and refuses that session's spins until its round closes.
- **Storage** is one append-only journal file: a JSON record on each line, written to disk before the server answers. Sessions and balances are rebuilt from it at start. This matches Decision 25j and makes recovery testable: stop the process at any step, restart, and compare. A memory store serves tests. The journal suits one local process only. A database behind the same storage system comes with the first operator plan.

### Running it

- **Locally,** the server listens on `127.0.0.1:8180` and the client's dev server on `127.0.0.1:5273`. Both ports are settings, so a worktree can choose its own. The page calls the server only through relative `/api` paths, which the dev server forwards. Preview data is play money in a journal under an ignored folder.
- **In CI,** one `mechanaria` job runs format, lint, types, unit tests and builds for the affected Mechanaria projects, and the client's browser tests in its own Chromium. `check` requires it when the route names it.
- **First spin.** Slice 14 measures the time from opening the page to the spin button being ready, and the number and size of the files fetched before that. It records the figures as evidence. It sets no limit yet: the owner chooses the budget once the first figure exists.

### Proposals the owner has not confirmed

These were laid out in the design discussion and drew no objection. They are not decisions. Merging this plan approves them as written here.

| Proposal | This plan | Where |
| --- | --- | --- |
| What "the math is truth" covers: the math for outcomes, amounts, modes, events, symbols and grid sizes. The backend for which round was picked and the balance. The game document for look, order and timing | Adopts | Slices 7 and 13 |
| The game document is checked against the math package, and a released game pins the package's math identity | Adopts | Slice 7 |
| Adding a math package scaffolds the game | Defers to the studio plan | |
| A new feature type needs new Emotiona events first | Adopts as a rule. The milestone uses only the events of a Lines game with one win rule | Slice 3 |
| Wallet calls may be refused or time out. Money is whole minor units with a currency. A round goes opened, debited, picked, credited, closed, and is picked only after a successful debit. Recovery resumes from any step | Adopts | Slices 12 and 13 |
| An operator is one sealed backend group behind fixed faces (wallet, session launch, rules). Play money is the first | Adopts | Slice 13 |
| Three truths: Emotiona for what happens, Scenaria for how it looks at rest, Mechanaria for behavior, motion, timing and money | Adopts | Design |
| The scene format belongs to Scenaria, and what Mechanaria needs is added there first. Non-visual attachments live in the game document, keyed by scene | Adopts | Slices 2 and 8 |
| Modules bring no look of their own, and a look drawn by code is a flagged exception. Symbol ids come from the math and their look from Scenaria | Adopts the rule and the flag, with the three exceptions above | Slices 7, 9, 10 and 11 |
| The milestone may use a fixture scene in Scenaria's format | Adopts | Slice 8 |
| A reference is stored by element id once resolved. Matching by name only fills an empty reference | Adopts. Storing the id is the editor's step, so here an empty reference is filled at load | Slice 6 |
| Exposing a child's trigger on a group also exposes the event that finishes it | Adopts | Slice 6 |
| "Answer this event with nothing" is a deliberate, visible state. A missing orchestration stays an error | Adopts | Slices 2 and 7 |
| An unset reference warns, and the module skips that part. It blocks publishing | Adopts the warning and the skip. Publishing does not exist yet | Slice 7 |
| What the editor needs from the engine: it runs inside the editor, only the game document is edited, inspectors and pickers are generated, and snap gives round scrubbing | Adopts as limits on the engine. A changed document is applied by building the engine again and snapping to the same step. Finer live updates belong to the studio plan | Slices 2, 7 and 8 |
| Session start sends the rules into the frontend's model | Adopts. Autoplay and turbo are carried but have no controls yet | Slices 3 and 14 |

### Left for later plans

Builders do not drift into these.

- **The studio:** the [Mechanaria studio](mechanaria-studio.md) plan covers opening, running and tuning a game. Still left are the other editing screens, scaffolding from a math package, adding a module with its template and default orchestrations, storing references by id, detaching a group, and the text form of orchestrations (Decision 6).
- **Scenaria's side:** several scenes for one game, more layouts, a text element and symbol art. They belong to Scenaria's plans, in its repository until it moves.
- **More library:** any module, group or event beyond Decision 31 and a Lines game with one win rule. No free spins, no features, no second mode. Also a module with two halves, a `shared` library, and library versions that rise: when one must, ranges, old versions kept, and updating a link.
- **The per-mode tools of Decision 32:** adding before or after for one mode, settings for one mode, and replacing. Pocket Lines has one mode. The three phases and shared ownership are built.
- **Operators:** third-party wallets, launch tokens, jurisdiction rules, real money and a database.
- **Loading:** the publish step, load tiers, a loading scene and levels of detail (Decision 29). The milestone loads what its one scene needs and shows a plain progress bar.
- **Languages and layouts:** more than one text table, which the format allows, and portrait and other screen shapes (Decision 28). The milestone scales the one landscape layout to fit.
- **Transitions between scenes,** though the stage holds a list from the start. **Autoplay and turbo controls, accounts, and deployment.**

### What can start together

Slices 1 and 2 merge once the monorepo's Slice 6 has merged. Both edit the CI and workspace files, as their `Touches` show, so a build takes them one after the other. Either order works. After Slice 2, Slices 4, 5 and 8 go ahead separately, because the contract comes with samples. Slice 3 follows Slice 4, so that its sample rounds are real ones. Slice 12 follows Slice 3, and Slice 6 follows Slice 5. Slices 9, 10 and 11 run side by side once Slices 3, 6 and 8 have merged. Slice 7 needs Slices 3 and 6. Slice 13 needs Slices 1, 4, 6 and 12. Slice 14 joins everything.

**Building ahead.** On Dec 25, 2026 the owner chose not to wait for the monorepo before building. Slice 2, and the slices after it that only add new Mechanaria folders, may be built before the monorepo's Slice 6 merges. Each is a draft pull request, stacked in the order above, with its own review and CI. None merges into `main` before the monorepo's Slice 6 has merged. Each then merges in order under its own merge policy, rebased onto the monorepo's work, and Slice 2 fits its CI job to that plan's routes. Slice 1 does not start early, because it moves an Emotiona library and needs the product boundary test. Slices 13 and 14 wait for it.

Slices 9, 10 and 11 do not wait for Slice 7. They need the event shapes, the sample rounds and the engine's model fields, which all come with Slice 3. Their tests set those fields by hand and send events one at a time. The walk itself is first joined to real modules in Slice 14. The library layout changes no order. A module or group imports only the core, so it builds and tests without an engine side library. Module slices still wait for the slice that wrote the contracts and stand-ins they use: Slice 8 for the stage, Slice 12 for storage.

| Shared surface | Owned by |
| --- | --- |
| CI job and route for Mechanaria | Slice 2. Slice 8 adds browser test steps inside that job only. Slice 13 adds the routing test for the reader |
| Schemas, samples and the numbered rules | Slices 2 and 3. Until Slice 14 merges, a slice that finds one wrong fixes the schema and its samples in its own pull request and says so. After that, only samples and optional fields are added |
| The demo's game document | Slice 14. Slice 2 keeps a draft among its samples. Module slices use small test documents of their own |
| Descriptors of the first library | Slice 2 drafts them as samples. Slices 9 to 13 each own the real ones, inside their module libraries |
| The fixture scene and its art | Slice 8, with every element the three groups need |
| The workbench page and each app's registry | Slice 8 for the client, Slice 12 for the server. A later slice only adds its libraries to a registry |
| Tags, the boundary table, the tools, the library command and the layout test | Slice 2, which tests every rule. A later slice that finds one wrong fixes it in its own pull request and says so |
| System contracts and stand-ins in the core | Slice 2 writes the clock's. The slice that builds a system writes the rest, in the core's folder for its side. Each has its own import path, so no slice edits a shared entry file |
| `apps/emotiona/release-rule.json` | Slice 1 here and Slice 5 of [Emotiona AI chat](emotiona-ai-chat.md) both edit it |

Slices without a `Risk` line were judged to carry none of the named risks. Slice 3 defines a protocol, but nothing built depends on it when it merges, its samples are real rounds, and the table above lets a later slice correct it before the milestone. Slice 8 changes steps inside Mechanaria's own CI job and no route. The rest add new code that nothing else depends on yet, in libraries bound by rules that Slice 2 sets and tests.

## Slices

### Slice 1: Share the package reader

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** slotbench-monorepo/6
- **Risk:** shared protocol
- **Touches:** `libs/emotiona/consumer/**`, `libs/shared/emotiona-consumer/**`, `apps/emotiona/release-rule.json`, `apps/emotiona/runtime-packages.json`, `apps/emotiona/studio/package.json`, `apps/emotiona/studio/project.json`, `apps/emotiona/studio/vite.config.ts`, `apps/emotiona/studio/e2e/**`, `**/eslint.config.mjs`, `scripts/ci/**`, `scripts/release/**`, `.github/workflows/ci.yml`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package.json`

**Outcome** The package reader is a shared library that Emotiona and Mechanaria may both use. Emotiona works as before.

**Changes for members** One Emotiona changelog entry for the move. Screens and results stay the same.

The slice covers:

- The move as [designed](#the-reader-and-the-product-boundary), in two commits: renames only, then edits.
- The version rule, the runtime package list, the input guard and the CI routes, all following the new folder.
- The lint rule for product tags, which the monorepo plan left for the first shared library. It goes into the lint settings of every project the workspace then has: Emotiona's, the site and the reader. It needs the `@nx/eslint-plugin` development package, which this slice adds unless Slice 2 already has. If the rule cannot follow this workspace's imports, the slice adds no rule, leaves the product boundary to the monorepo's graph test, and says so.
- The workspace entry for `libs/shared/*`.
- No change to the reader's behavior or to its npm and project names. Only folder paths change: in the reader's tests and project file, in Studio's project file, and in the two Studio browser specs that import the reader by path.

One detail needs care. The reader's tests read the archives that the Rust export tests write. Those are files, not imports, and they stay in Emotiona's export library as declared test inputs. If the boundary test counts that as a shared library using a product, the slice stops and this plan is revised. It does not move the archives itself, because that would rewrite tests in both products.

**Verify** Built Studio files match the parent commit byte for byte before stamping. The input guard passes. The reader's tests, Studio's verifier tests and the two browser specs pass with only paths changed. A temporary project in a second product that imports the reader passes the boundary test, and one that imports `emotiona-export` fails it. With two temporary libraries in different products, an import from one into the other fails lint, and an import of the reader passes. A routing test with that temporary project shows a reader change running its checks and Emotiona's. A later change to the reader alone still counts as an Emotiona version, and a change under `libs/mechanaria` does not. The owner opens the offline verifier in a preview and verifies one archive. To undo, revert the pull request.

### Slice 2: Workspace, module contract and game document

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** slotbench-monorepo/6
- **Risk:** shared protocol
- **Touches:** `libs/mechanaria/engine/core/**`, `libs/mechanaria/games/pocket-lines/**`, `libs/mechanaria/tools/**`, `libs/mechanaria/AGENTS.md`, `libs/mechanaria/CLAUDE.md`, `.github/workflows/ci.yml`, `scripts/ci/**`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`

**Outcome** The frontend, the backend and the runtime can be built separately against one agreed description of a module and of a game. Nothing runs yet.

The slice covers:

- The `mechanaria-engine-core` library, the `mechanaria` CI job and its route. Its package file gives each system's contract its own import path. Also the `mechanaria-pocket-lines` library, made with the command below and holding no content yet, which Slices 4, 8, 13 and 14 fill. The workspace entries of the [layout](#layout) come here, so later slices need not edit that file.
- The `mechanaria-tools` package and the boundaries of the [layout](#layout): the tags, the lint rule's table, the bans on `pixi.js` and on the reader, the layout test, and the command that makes a library. `@nx/eslint-plugin` comes here unless Slice 1 already added it.
- The descriptor: settings with defaults, triggers with the event that finishes each (Decision 25d), events, reads, references with their default part names (Decision 13), model fields, default orchestrations (Decision 25f), placeholder sounds (Decisions 11 and 23), and looks drawn by code. A place for placeholder scene pieces is reserved and unused, because creating them needs Scenaria's commands.
- The TypeScript interface a running module or system offers: call a trigger, listen for an event, read, and snap (Decision 25c). A group offers the same one (Decision 7). The clock's contract and stand-in come here too, because both sides and the runtime use them. So does the shape of an app's registry.
- The game document as [designed](#documents-and-schemas), with groups, exposure, library links and overrides (Decisions 7 and 18), orchestrations and blocks (Decisions 3 and 20), the sound bank, per-scene attachments and the text table (Decisions 23 and 30).
- Schemas, samples and numbered rules. The samples include draft descriptors for the first library (Decision 31) and a draft Pocket Lines game document that uses them. Each module slice replaces its drafts with real descriptors, and Slice 14 writes the real game document.
- `libs/mechanaria/AGENTS.md` with the rules code must follow, from Decisions 5, 25 and 35 and the layout.

The descriptor and the document are what the approved editor study must be fed from. Check each against the approved study, [`docs/plans/mockups/mechanaria-engine/15.html`](mockups/mechanaria-engine/15.html), which [Slice 15](#slice-15-studio-shell) owns and describes: every field in its inspector, group face, mode map and orchestration views needs a home in this data.

**Verify** Each valid sample passes and each invalid one fails with its reason. The committed JSON Schema files match the TypeScript. A document that uses a trigger, event or reference that no descriptor publishes is refused. The pull request lists each part of the mockup's inspector and dock with the field that feeds it, or says what is missing. With temporary libraries, an allowed import passes lint and a forbidden one fails, for each row of the boundary table, for a frontend library that imports a backend one, for `pixi.js` outside the engine frontend library, and for the reader in a frontend file. The same reader import passes in a test file. An import through a system's own path resolves in types, tests and lint. The layout test fails a library with a missing or wrong tag, a wrong name, a version that differs from its descriptor or group data, or settings of its own. The command makes a library that passes lint, types and the layout test. A change to the tools re-runs the Mechanaria libraries and starts no Emotiona job. This slice changes what `check` requires, so its routing tests cover a Mechanaria change that starts only the `mechanaria` job, a new library with its lockfile entry that does the same, an Emotiona change that does not start it, and a failed or missing `mechanaria` job that fails `check`. The owner reviews the route table in the run summary.

### Slice 3: Wire contract

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2, Slice 4
- **Touches:** `libs/mechanaria/engine/core/**`

**Outcome** The client and the server can be built separately against one agreed set of messages, with real rounds as samples.

The slice covers:

- Schemas and samples for the session start, the spin request, the round answer and errors, as [designed](#one-round-money-and-storage) (Decisions 14 and 25h).
- The recorded round: the seven event kinds of the [demo package](#the-demo-package) (`round-started`, `spin-started`, `drawn`, `grid-revealed`, `win-rules-evaluated`, `award-applied` and `round-completed`), kept exactly as the package records them. Copies of the two rounds from Slice 4 are the valid samples. A round with any other kind is refused with a clear reason.
- Money, the one function that turns a recorded amount into minor units, the rules sent at session start, the session id, and the request id that makes a spin safe to repeat and to resume.
- The model fields the engine declares: the lifecycle, the rules, the bet, the balance and the win as settled and shown values, and the round with its cursor.
- The math facts the core takes in place of a package.

**Verify** Each valid sample passes and each invalid one fails with its reason: a missing field, money with a fraction, an unknown event kind, a running total that does not add up, an award that names no recorded win. The amount function is tested on a bet that leaves a fraction. No message needs a TypeScript-only type.

### Slice 4: Pocket Lines package

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `libs/emotiona/export/tests/**`, `libs/mechanaria/games/pocket-lines/**`

**Outcome** The demo game has a real, verified math package that anyone can rebuild. No Pocket Lines archive is committed today, so this slice makes one.

The slice covers:

- A Rust test in Emotiona's export library that builds the [demo package](#the-demo-package): the committed Pocket Lines game JSON with one line win rule added, and its starting payout plan (no win 65%, 1× 7%, 2× 7%, 3× 9%, 4× 12%, cap 8×), with a fixed seed prefix and budget. It is a seeded archive of kind `verified` with both optional reports, so version 3. It has no features, no required capability and no visual kit.
- A test that, for every stop combination, the game with the win rule pays what plain Pocket Lines pays.
- A small pool, under 256 KiB, so the file is cheap to keep in Git.
- The archive committed in `libs/mechanaria/games/pocket-lines`, with its SHA-256 and its `mathHash` written beside it. Neither value exists until this slice builds the file. From then on the game document pins the `mathHash`. The Rust test pins the same SHA-256 and reads no Mechanaria file, so neither product depends on the other's folder.
- Two recorded rounds, one loss and one win, copied out as sample JSON for the slices that have no reader. The win is on two lines if the pool holds such a round.
- The command that rebuilds the archive.
- No Emotiona version: a Rust test file adds none, and neither does a file under `libs/mechanaria`.

**Verify** The Rust reader verifies the archive and replays every round. Building twice gives the same bytes. The pinned SHA-256 matches the committed file on both sides. The odds in the manifest match the payout plan. The event kinds that occur in the package are exactly the seven listed under Slice 3, no more and no fewer. Every `award-applied` names a win in the `win-rules-evaluated` before it, and that win lists its cells. If any of this fails, or the two games pay differently, the slice stops and Decision 34 goes back to the owner.

### Slice 5: Model store and action blocks

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `libs/mechanaria/engine/core/**`

**Outcome** An orchestration written as data runs against stand-in modules, and can be cancelled at any point.

The slice covers:

- The model store: typed fields, settled and shown values kept apart, subscriptions, and writes allowed only to actions and the engine (Decisions 4, 25a and 25b).
- The interpreter for every block in the [design](#documents-and-schemas). Conditions read only the model.
- Calling a trigger and waiting for its finishing event, or calling and going on (Decision 25d).
- Cancelling: a running orchestration stops, its modules snap to the model, and first-of cancels the branches that lose (Decision 25c).
- Every wait in the tests driven by the clock's stand-in from Slice 2.

**Verify** Tests run each block alone and nested. A module that tries to write to the model fails. Cancelling at every step of a sample orchestration leaves the stand-in modules in the state the model describes. A waiting orchestration never outlives its cancel.

### Slice 6: Groups, library links and event answers

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 5
- **Touches:** `libs/mechanaria/engine/core/**`

**Outcome** A game document with nested groups and library links becomes one running graph.

The slice covers:

- Sealed groups: only what a group exposes can be reached. Exposing a child's trigger also exposes its finishing event. A group runs behind the same interface as a module (Decision 7).
- Library links, with overrides of settings, references and single orchestrations (Decision 18). A link names a library and one exact version, and both are checked against a registry that the app passes in. Detaching is the studio's.
- References: an explicit element or sound wins, and an empty one is filled by the named part under the module's root (Decisions 12 and 13). The scene tree comes in as plain data.
- Answers to one event: every orchestration that answers it, owned by the game or a group, runs in its phase. Those in one phase run together, and the next event waits for all of them (Decision 32).
- Orchestrations started from outside the round: a module's or system's event, or a group's trigger (Decision 8).

**Verify** Reaching into a sealed group fails when the document loads. So does a link to a library the registry lacks, or holds at another version. An override changes one setting, one reference and one orchestration, and nothing else. Two groups that answer the same event both finish before the next event starts, in phase order. A reference with no match stays unset and is reported.

### Slice 7: Round walk, game check and mode map

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 3, Slice 6
- **Touches:** `libs/mechanaria/engine/core/**`

**Outcome** The engine walks a real recorded round from start to end with stand-in modules, and says what is wrong with a game document before it runs.

The slice covers:

- The lifecycle: loading, idle, waiting and presenting, visible in the model (Decision 20).
- The walk: the whole round is in the model as settled values from the start, and a cursor marks what has been shown. Each event runs its answers. An orchestration may read ahead and may claim the events that follow (Decision 8).
- The end of a round: shown must equal settled, or the engine reports an error (Decision 25b).
- Shown values. As the cursor passes an event, the engine sets the shown values of the fields it declares. Fields the game declares are set by blocks.
- Jumping to any step, by one path: the engine walks from the round's start to that step in no time. Waits return at once, triggers are not called, and blocks that set the model or branch still run. Then every module snaps once. Skipping to the end and resuming after a reload use this path, and the editor's round scrubber will too.
- The game check, which takes one graph of the document, its descriptors, the math facts and the scene as plain data. It runs for one graph at a time, because no library sees the descriptors of both sides. For either graph, a math identity that differs from the pinned one is an error (Decision 21). The rest applies to the frontend graph only, because only it presents the recorded round and uses a scene. Errors: an event kind in the math facts with no orchestration and no "answer with nothing", a symbol the document names that the math lacks, and a referenced scene whose grid differs from the math's. Warnings: an unset reference and a look drawn by code.
- The mode map as data, derived from the lifecycle and the math's modes (Decision 20).

**Verify** Both sample rounds walk to the end with shown equal to settled. Jumping to each step and walking on gives the same final model as walking straight through, for engine fields and for a field a block sets. A stand-in orchestration claims the awards after a win, and they do not run their own answers. A document with one missing orchestration fails the check and names the event. Marking it "answer with nothing" passes. A backend graph that answers no round event passes. A wrong symbol, a wrong grid size and a wrong math identity each fail with their reason, and an unset reference and a look drawn by code each warn. The mode map for the demo has one mode with every event kind listed.

### Slice 8: Stage, scene and client shell

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 2
- **Touches:** `libs/mechanaria/engine/frontend/**`, `libs/mechanaria/engine/core/src/systems/frontend/**`, `libs/mechanaria/games/pocket-lines/**`, `apps/mechanaria/client/**`, `.github/workflows/ci.yml`, `pnpm-lock.yaml`

**Outcome** The client shows the demo's scene at rest, exactly as Scenaria would draw it, and its elements can be moved by name.

The slice covers:

- The fixture scene, its placeholder art and the asset manifest, as [designed](#scenes-and-rendering). It has the elements the three groups need: a reel area, a spin button, bet buttons, and places for the balance, bet and win readouts.
- The `mechanaria-engine-frontend` library, with the narrow scene reader and the stage system: scenes on stage as an ordered list, bring on, take off and reorder (Decisions 16 and 17). Each element can be moved, faded and shown relative to rest. Nothing can change depth (Decisions 10 and 25e).
- A text node and a drawing node that code can attach to an element. They are the flagged exceptions of the design.
- The assets and clock systems. Each system publishes a descriptor like a module (Decision 22). The contracts and stand-ins of the stage and the assets go in the core, and each system gets its own import path, as the [layout](#layout) says.
- Scaling the one layout to fit the window.
- The client app with two pages. The game page shows the scene at rest. The workbench page lists every library in the client's registry, and every system, from its descriptor, with a button for each trigger, a log of events and a Snap button. It is for local use and is the first thing generated from descriptors.
- The client's registry file, which holds no module yet.
- The client's browser tests in CI, as steps inside the `mechanaria` job. No route and no rule of `check` changes.

**Verify** At rest, outside the reel opening, the client's picture matches the reference picture from Scenaria's renderer, with any tolerance stated. A scene with another schema version is refused. Two copies of the scene on stage draw in stage order, either way round. A deliberate import of the engine frontend library into the core fails lint, and so does `pixi.js` in any other library. In a local preview, a reviewer opens the workbench, moves and hides an element through the stage's triggers, and presses Snap to return it to rest.

### Slice 9: Reel set

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 3, Slice 6, Slice 8
- **Touches:** `libs/mechanaria/modules/reels/**`, `libs/mechanaria/modules/symbols/**`, `libs/mechanaria/groups/reel-set/**`, `apps/mechanaria/client/**`, `pnpm-lock.yaml`

**Outcome** The reels spin and stop on a recorded grid.

The slice covers:

- The Reels module (strip motion: spin, stop each reel, stop all at once) and the Symbols module (which symbol is in each cell), each its own library with its descriptor and settings.
- The Reel set group, a library of its own, which exposes spin and stop and answers `spin-started` and `grid-revealed` (Decisions 31 and 32).
- Cells laid out from the scene's grid opening, columns and rows. Which symbols show comes from the round, never from the scene (Decision 21). The provisional symbols a Scenaria scene lists are ignored.
- Placeholder symbols drawn by code and flagged.

**Verify** Tests with a stand-in stage cover a spin, a stop on a given grid, a stop during the spin, and a snap at every point, which always shows the grid in the model. The tests send the events of Slice 3's sample rounds one at a time. An import of Symbols into Reels fails lint. In the workbench, a reviewer spins, stops on the sample win, and snaps in the middle of a spin.

### Slice 10: Win presentation and sound

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 3, Slice 6, Slice 8
- **Touches:** `libs/mechanaria/modules/win-highlight/**`, `libs/mechanaria/modules/counter/**`, `libs/mechanaria/groups/win-presentation/**`, `libs/mechanaria/engine/frontend/src/systems/audio/**`, `libs/mechanaria/engine/core/src/systems/frontend/**`, `apps/mechanaria/client/**`, `pnpm-lock.yaml`

**Outcome** A win is shown and heard: the winning cells are marked and the amount counts up.

The slice covers:

- The Win highlight module and the Counter module, each its own library with its descriptor.
- The Win presentation group, a library of its own. It answers `win-rules-evaluated` by marking the cells of each accepted win, and each `award-applied` by counting up to the new total. Both come from what the round records (Decision 25i). It claims no events.
- The audio system, with its contract and stand-in in the core, and the sound bank: a sound is played by a module reference, by an orchestration action, or because its scene is on stage (Decision 23).
- Placeholder sounds as small committed files, kept in the module libraries as their template content. A game's sound bank holds copies (Decision 23).
- Sound that starts only after the player's first press, as browsers require.

**Verify** Tests cover one win, two wins on two lines, a loss (nothing shown), and a snap during the count, which shows the final amount. The shown win equals the settled win at the end. An import of the engine frontend library into a module fails lint. In the workbench, a reviewer plays the sample win with sound and snaps halfway.

### Slice 11: HUD

- **Status:** authorized on Dec 25, 2026
- **Merge:** on green
- **Depends on:** Slice 3, Slice 6, Slice 8
- **Touches:** `libs/mechanaria/modules/button/**`, `libs/mechanaria/modules/label/**`, `libs/mechanaria/groups/hud/**`, `libs/mechanaria/engine/frontend/src/systems/input/**`, `libs/mechanaria/engine/core/src/systems/frontend/**`, `apps/mechanaria/client/**`, `pnpm-lock.yaml`

**Outcome** The player has a spin button, bet controls, and readouts for balance, bet and win.

The slice covers:

- The Button and Label modules and the HUD group, each its own library.
- The input system, with its contract and stand-in in the core: pointer and keyboard, with Space for spin.
- Words from the game document's text table. Numbers and money formatted from the session's language and currency (Decision 30).
- Bet steps from the rules in the model. Buttons are off while the lifecycle field says waiting or presenting, except where a press means skip. Tests set these fields by hand.

**Verify** Tests cover each button state, the bet at its lowest and highest level, money in two currencies and two languages, and a label with a missing word, which shows its key and is reported. An import of the engine frontend library into the HUD group fails lint. In the workbench, a reviewer steps the bet up and down and presses spin with the pointer and with Space.

### Slice 12: Backend systems, wallet and round store

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 3
- **Risk:** data
- **Touches:** `libs/mechanaria/engine/backend/**`, `libs/mechanaria/engine/core/src/systems/backend/**`, `libs/mechanaria/modules/wallet/**`, `libs/mechanaria/modules/round-store/**`, `apps/mechanaria/server/**`, `pnpm-lock.yaml`

**Outcome** The backend can keep money and rounds in records that survive a stop at any moment.

The slice covers:

- The `mechanaria-engine-backend` library with the storage, random and clock systems, each with a descriptor (Decision 22). The contracts and stand-ins of storage and random go in the core, and each system gets its own import path. Storage is the journal of the [design](#one-round-money-and-storage), with a memory version for tests.
- The Wallet module, its own library: debit, credit and rollback, each with a transaction id. Repeating a call with the same id changes nothing and returns the first result. A debit is refused when the balance is too low (Decisions 19 and 25j).
- A wallet stand-in for tests that can refuse or time out, as an operator's wallet may.
- The Round store module, its own library: a round as a stored sequence of steps, with the three ways to close and the ids of the [design](#one-round-money-and-storage). It refuses any other order, such as a pick before a debit or a credit after a rollback.
- The server app's project, which for now holds only its registry, the command below and the tests on the real journal. Modules and real systems can meet only in an app.
- Records that are only ever added. A correction is a new record.

**Verify** Tests store a settled round with a win, a settled round with a win of zero, a refused round and a voided round, and refuse every other order. They stop the store after every record of a round, restart it and find the same balance and steps. A half-written last line is ignored and reported. The same transaction id sent ten times moves money once. An import of Round store, or of the engine backend library, into Wallet fails lint. The owner runs one command that plays a scripted round against a journal file, stops halfway, restarts and prints the balance and the journal, and compares it with the expected output in the pull request.

### Slice 13: Play money operator and server

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 1, Slice 4, Slice 6, Slice 12
- **Risk:** concurrency
- **Touches:** `libs/mechanaria/modules/session/**`, `libs/mechanaria/modules/round-picker/**`, `libs/mechanaria/groups/play-money-operator/**`, `libs/mechanaria/engine/backend/src/systems/http/**`, `libs/mechanaria/engine/core/src/systems/backend/**`, `libs/mechanaria/games/pocket-lines/**`, `apps/mechanaria/server/**`, `scripts/ci/**`, `pnpm-lock.yaml`

**Outcome** A local server starts a play-money session, and picks and settles a real Pocket Lines round on request.

The slice covers:

- The Session and Round picker modules, each its own library. The picker verifies the package with the shared reader at start and samples with the reader's exact sampler from the random system.
- What the picker accepts: only a seeded package of kind `verified`, with no seed shortfall, no required capability and no event kind outside Slice 3, whose math identity is the one the game document pins. Anything else stops the server with the reason.
- The math facts, derived by the picker. A test in the server app, the one project that may import both the picker and the game's library, keeps the committed copy equal to them.
- The Play money operator group, a library of its own: one sealed group behind the wallet, session and rules faces (Decision 19).
- The spin flow and the recovery flow as locked orchestrations on the shared core (Decisions 14 and 25g), with the round steps, timeouts and recovery of the [design](#one-round-money-and-storage). The pick happens only after a successful debit.
- The HTTP system, and the server app grown into a server for the wire contract. Every request is checked against its schema.
- One spin at a time for each session, the repeat-safe request id, resuming a session by its id, and the bet level check of the design.
- The routing test for the reader, now that a Mechanaria project imports it.
- A command that sends a session start and a spin to a local server.

**Verify** Tests cover a refused debit, a debit that times out and is retried, a pick that fails after a debit and is rolled back, a credit that times out and is retried and never rolled back, a win of zero, a repeated spin request, two spins sent at once for one session, a stop after each step of the round followed by a restart, and a restart while the wallet cannot be reached. In every case the balance equals the start, minus the bets of settled rounds, plus the recorded wins. The server refuses a damaged archive, a wrong math identity and a bet level that leaves a fraction. The acceptance rule also refuses hand-made cases of an illustrative archive, a `development` package and a package that requires a capability. Sampling with a fixed seed gives the same rounds as the reader's own test. A change to the reader runs Emotiona's checks and the `mechanaria` job. Changing the committed math facts makes its test fail. An import of Session into Round picker fails lint. The owner starts the server, spins with the command, stops the server in the middle of a round, restarts it, and sees the round closed and the balance right.

### Slice 14: One round, end to end

- **Status:** authorized on Dec 25, 2026
- **Merge:** after testing
- **Depends on:** Slice 7, Slice 9, Slice 10, Slice 11, Slice 13
- **Touches:** `apps/mechanaria/client/**`, `apps/mechanaria/server/**`, `apps/mechanaria/README.md`, `libs/mechanaria/engine/frontend/src/systems/network/**`, `libs/mechanaria/engine/core/src/systems/frontend/**`, `libs/mechanaria/games/pocket-lines/**`, `pnpm-lock.yaml`, `docs/plans/evidence/mechanaria-engine/**`

**Outcome** Someone opens the client, presses spin, and sees a real Pocket Lines round play out with the balance right. This is the first milestone (Decision 24).

The slice covers:

- The network system, and the client's lifecycle against the server: session start, spin, waiting, presenting, idle.
- The finished Pocket Lines game document: three linked frontend groups and the operator group, each at its library's version, the sound bank, the text table and the link to the scene. Every event kind that no group answers, such as `drawn`, is marked "answer with nothing" and listed in the pull request. If the document needs an orchestration of its own, the pull request says why.
- Skip: a press during the presentation jumps to the end of the round. Reload and a lost connection: the client says so when the server is away, and resumes as the [design](#one-round-money-and-storage) says.
- The game check, one graph at a time. The server checks the backend graph at start. A client test checks the frontend graph against the committed math facts. The demo passes with only the three known warnings.
- A headless test that walks every round in the package with the real modules. It is a test file in the client app, so it may read the package, and the client gains the reader as a development dependency.
- The first-spin measurement, recorded as evidence.
- A short guide to running the demo.

**Verify** The browser test starts a session, spins until it has seen a win and a loss, and checks the readouts against the server's journal after each round. It also covers skip, reload during a round, the server stopping mid-spin, a spin that never reached the server, a round still pending at session start, and a balance too low to bet. The owner tests a local preview:

1. Open the client. The scene, the balance and the bet show.
2. Press spin. The reels spin and stop, and the balance drops by the bet.
3. Spin until a win. The winning cells are marked, the win counts up with sound, and the balance ends right.
4. Press spin during a round. It jumps to the end with the same result.
5. Reload during a round. The page comes back at the end of that round with the same balance.

### Slice 15: Studio shell

- **Status:** superseded by [Mechanaria studio](mechanaria-studio.md)
- **Merge:** after testing
- **Depends on:** Slice 14

Mockup: [Mechanaria studio shell](mockups/mechanaria-engine/15.html). Study `studio-shell@1`, layout A "Stacked rail", all eight entries of its guided path.

**Outcome** Mechanaria's editor opens a game in the approved shell (Decision 33).

The [Mechanaria studio](mechanaria-studio.md) plan replaces this slice and builds the shell in slices of its own. It takes its interface parts from the shared interface library. Two questions that this slice waited for are not decided there and are left to a later studio plan: how the studio reaches Scenaria's editing commands, and how people sign in.

The text below stays as the record of the approved study. The slices above check their data against it. Only layout A is approved. The file also holds layouts B and C, which were not chosen. The study uses a made-up game, and loading, languages and portrait were not designed in it.

- **The file** is `docs/plans/mockups/mechanaria-engine/15.html`, the approved revision, unchanged. It is one self-contained page.
- **To check it is the approved file,** run `git hash-object docs/plans/mockups/mechanaria-engine/15.html`. It prints the blob id `ae7546ec73fffefcc3bd32eb2b17f4fe0a6d902d` on any machine. The stored file has LF line endings, 168,816 bytes and SHA-256 `7397536ba85948a5a74ad013bb6097ec7361a2ee7d1070806fab8939a3a75226`, which `git show HEAD:docs/plans/mockups/mechanaria-engine/15.html | sha256sum` prints. A Windows checkout may convert the line endings, and then a plain hash of the working file differs.
- **To read it,** open it in a browser and pick layout A at the top. Then follow the eight entries of the guided path: Shell, References, Sealed group, Mode map, Add a module, Orchestration, Scrub a round and Sound bank. These are not the steps of the round scrubber inside the page, which has its own count.

What the study shows, and what must feed it:

- The two graphs in one left rail, modules over scenes, with the links between them shown by highlights and tags (Decisions 9 and 17).
- An inspector generated from a module's descriptor: its references with defaults folded away, its sounds and its settings (Decisions 12 and 13, Slice 2).
- A sealed group and its public face (Decision 7, Slice 6).
- The generated mode map, with a missing orchestration as an error (Decisions 8 and 20, Slice 7).
- One orchestration as blocks (Decision 20), and as text (Decision 6).
- A recorded round to scrub, with settled and shown values side by side (Decision 25b, Slice 7).
- The sound bank and a scene's "plays while on stage" list (Decision 23).

**Verify** Set by the slices of the studio plan.

## Considered and set aside

- **An entity-component system or class inheritance as the organizing idea.** Decision 2.
- **One library for each side, one library for each system, or side-first folders with the modules beneath.** Decision 35 chose a library for each module and one for each side's systems. Side-first folders would split a two-sided module across the tree. A custom import check was dropped, because tags and Nx's lint rule do its work.
- **Orchestrations written as code, free wiring between any actions, or a hand-drawn state graph at the top.** Data and structured blocks keep skip, a text form and a readable editor possible (Decisions 3 and 20).
- **A list of roles between modules and scenes, lookup by name or tag with no references, modules that live inside scenes, or groups that carry artwork or scenes.** Decisions 9, 13 and 17. Swappable implementations behind one face on the frontend are parked, not adopted.
- **Open groups, one orchestration for a whole round that pulls from the model, library groups that are only copied, or links that carry settings only.** Decisions 7, 8 and 18.
- **A Rust backend now, a plain round server with no engine concepts, an operator-ready backend from the start, or a preview server with no records.** Decisions 14 and 19.
- **Mechanaria never editing scenes, one combined studio inside Scenaria, a scene for each orientation, or layout by rules.** Decisions 15, 27 and 28.
- **Sounds defined inside scenes or locked inside modules. Words stored in the scene, or text baked into art as the general rule. Hand-made load groups, loading everything first, or progressive loading in the first version.** Decisions 23, 29 and 30.
- **Large modules with many settings. Replacing a whole orchestration as the only per-mode tool, or patching single blocks for a mode.** Decisions 31 and 32.
- **The editor first, or a frontend with no backend, as the first milestone.** Decision 24.
- **Importing Emotiona's reader with an exception to the boundary rule, or writing a second reader.** The first weakens a rule that CI is about to enforce. The second copies careful verification code.
- **Waiting for Scenaria's move, copying its contract and renderer here, or drawing through its renderer.** The first blocks the milestone on unplanned work. The second gives the scene format two homes. The third keeps nothing a module could move.
- **Exporting the Pocket Lines package by hand from Studio, or using the plain package.** Nobody could rebuild the same bytes, and [the demo package](#the-demo-package) says why the plain one falls short.
- **A database for the first backend.** A journal file is enough to prove the record shapes and recovery.
- **A separate plan for the editor mockup.** One slice here keeps the study beside the contracts it constrains.

## Risks

- **Scenaria's scene format changes before it moves in.** The reader accepts one schema version and names the commit it was checked against. The swap to a shared contract is one later slice. Looks drawn by code could also become a habit, so each is listed in a descriptor and reported by the game check, and each names the Scenaria addition that ends it.
- **The contract is fixed before an editor or a real round uses it.** Slice 2 checks it against the approved study, Slice 3's samples are real rounds, and the workbench is generated from descriptors from the start. Until the milestone a slice may correct the contract, and the document has a version number for what is still missed.
- **Moving the reader disturbs Emotiona's release.** Slice 1 changes paths and no behavior, proves the Studio build is identical, and can be reverted.
- **Many small libraries.** About twenty libraries take their settings from one place, and the layout test fails one that differs. If Nx's lint rule cannot follow an import as this workspace resolves it, Slice 2 enforces the same table in the layout test, over the project graph, and says so. Slice 1 then adds no lint rule.
- **Shared files are busy.** Slices 1 and 2 both edit the CI and workspace files, so they are built one after the other. Slices 8 to 13 each add libraries, so each changes `pnpm-lock.yaml` and a registry file, as Slice 14 does for the client, and the later one rebases. Slice 1 shares the release rule with Emotiona AI chat. Check for open pull requests before starting either.
- **Browser tests need WebGL in CI.** Slice 8 finds out first. If the CI browser cannot draw, the picture test runs locally and its result goes in the pull request.
- **Time to first spin is measured late.** The first figure comes with Slice 14. Until then no slice may add a file to the first load without listing it in the asset manifest.
