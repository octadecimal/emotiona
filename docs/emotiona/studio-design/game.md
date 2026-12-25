# Game and Studio

[Master design](README.md) · [Mathematics](math.md) · [Planning map](roadmap.md)

## The designer's path

A math-first author starts with outcomes and lets Studio suggest a game. A game-first author brings specific reels, symbols, rules and pays. Both can lock any essential details, then refine everything else in the same workspace. Preserve the dark canvas, mint actions, landscape, symbols, animated feedback and legibility of the current Studio.

**Game → Targets → Optimize → Generate → Analyze → Export** is a guide, freely navigable in either direction. Optimization is optional. Keep local actions for fitting a paytable, reel or mix alongside the dedicated candidate comparison stage. Identify downstream results made stale by edits. Never change accepted results behind the user.

Adapt each stage to its task. Keep the shared collapsible utility panel for Inspector, Game preview, Math summary, Issues and Jobs. Preserve selected objects and editor position. Keep natural, requested and generated metrics easy to compare. History, undo and redo should be accessible without losing context. Use container-responsive editors, shared game state and separately saved layout state. A guided layout comes first. Multi-panel, pinned and customizable layouts come later. Phone studies use stacked controls. Check the sheet versus stacked treatment again during responsive design.

**Proposed landing behavior.** Quick start and creation from targets go to Targets. A template or custom game opens Game Overview. Reopening restores the last stage. Start from a playable 5×3 Lines example, allow custom setup, duplication, imports and personal templates. Example themes include classic fruit, ways, cascades, cluster wins, Free Spins and Hold & Spin. The exact catalog and default values remain open.

## Common editing model

- Show concrete resolved values even on automatic settings. Use Auto, Locked, Bounded and Preferred consistently. Editing an exact pay locks that value. Unlock makes it eligible for fitting. Disabled is a rule state. Inheritance describes where a value comes from and is independent of fit permissions.
- Let a mode inherit shared defaults, override selected properties, revert or detach. Changing an inherited value at the source propagates unless locally overridden. Explain affected references before structural changes. Preserve independent drafts and operator data on validation failure.
- The Game tabs share a mode selector and inspector. Highlight which properties differ from the parent. An example Free Spins mode can share symbols and lines but use different strips and a multiplier.
- Keep the Symbols and Paytable matrices read-only for now. Selection drives the inspector. Defer inline editing, multi-cell edits and spreadsheet shortcuts. Import is a separate capability.

## Game editors

**Symbols.** Stable game-wide identities with display names, compact IDs, colors, built-in icons, text, emoji or uploaded art. Mode participation, behaviors, awards and distribution can vary. Support groups with overlapping membership and per-reel overrides. Tier and rank describe design intent. Allow tied awards, relative rarity and pay ratios, group settings and reel restrictions. The optimizer can use these relationships, including explicit constraints. Reusable complete design profiles come later.

**Reels.** Ordered cyclic strips are the default. Independent weighted cell draws remain an alternative source within the same definition. Only the active source supplies natural odds. Weights, counts and ordered stops are linked authoring views. Weight is relative, count is integral, and order governs adjacency. Distinguish requested and achieved symbol frequency. Respect manually fixed counts, positions and whole strips. Surface conflicts instead of overwriting them. Author by hand, swap or arrange stops, copy, regenerate unlocked portions and import or export strips. A source change can alter reachability and invalidate results.

Each reel can independently specify minimum and maximum lengths for optimization or lock an exact length. No universal 50-stop floor was agreed. Support short cyclic strips, even shorter than the window. At six equiprobable stops one Diamond means 1/6, not 8%. Show the difference. Distinguish a preference for adjacency from exact constraints on allowed stacks, separation and visible counts. Clustering can change the joint distribution without changing counts.

Show each reel's stop numbers, wrap marker and visible window. Scroll one strip independently or shift all by the same integer delta modulo their respective lengths. Update while dragging. A frame-coalesced redraw is preferred to noticeable delay. Scrolling is view state. Editing an actual strip changes game math. Treat the mockup's destructive sample rebuild as a demo shortcut.

**Paytable.** Awards use total base-wager multiples throughout. Select symbol and match count, inspect progression, set exact awards, limits, preferences or disable a match. Support award increments with global defaults, finer overrides and preferred sets. Preserve locked values and bounds when previewing a row. Compare current and proposed curves, then apply or undo. Suggested progression shapes illustrate gentler and steeper relationships. Resolve conflicts with tier order explicitly. A later analytical view can attribute RTP to symbols and counts with a defined attribution policy.

**Layout and paylines.** Dimensions, grid shape and active cells belong to the game. Variable row counts, ways and cluster layouts need explicit limits. Paylines describe geometry. Select one position per reel, preview the highlighted path or overlay, mirror, duplicate, enable, disable, remove, load presets, generate distinct paths and undo. Heatmaps count enabled paths through each position. A copied path starts disabled. Explain duplicates and prevent double counting. In the current rectangular example there are 3⁵ distinct paths.

**Win Rules.** Reference line sets only where needed. Compose line, consecutive-reel ways, scatter, count, adjacent cluster and custom pattern rules on one grid. Define direction, minimum matches, qualifying symbols, grouping or adjacency, awards, priority, overlap and exclusivity. Distinguish resolution within one rule from summing, taking the highest or replacing awards across rules. Preserve an explanation of accepted and rejected matches. Highlight the actual paying positions. A painted test grid is a scenario, never evidence of natural reachability. Exact combinations of behaviors supported at first release remain to be scoped.

**Behavior catalog.** A symbol can combine regular, wild, scatter, multiplier, trigger, expanding, sticky, collector or blank behavior. Specify wild exclusions, own pay and whether use is required for a multiplier. Highest-only, additive bonuses and multiplicative stacking differ. For two 2× bonuses on a 10× award they give 20×, 30× and 40×. Define scope, order and reset points for each effect.

**Theme.** A game can carry a visual theme: a preset or custom palette, symbol frame, badge style, default artwork fit and an optional logo. Symbols can use uploaded PNG, WebP or SVG artwork. Uploads belong to a saved game. Theme and artwork are presentation only and never change game math. Removing artwork is undoable, while deleting an unused file is permanent.

## Features and game state

Modes and directed transitions describe the complete paid round. Templates compose the same reusable behaviors as manual authoring. Use event, condition and ordered actions, typed variables scoped to spin, feature or round, deterministic random choices and a restricted expression representation. Avoid state carried between paid rounds. Behavior families include grid operations, symbol changes, spin counters, awards, state, branching and random selection. Weighted coin values, mystery transformations and random positions should use common distribution controls and be replayable.

The first editor offers three synchronized views. **Flow** draws the definition automatically and opens properties for selected nodes and transitions. **Rules** edits structured behavior parameters in execution order. **Test** steps through grids, counters, transitions, awards and round totals. Allow manual scenarios, forced mode entry and state inspection separate from valid generated results. Share execution events with replay and export. Keep node layout separate from behavioral identity.

The Free Spins study illustrates a paid grid, scatter award, entry, consuming a spin, applying the current multiplier, updating it for the next spin, checking retriggers and only then deciding whether to exit. Two starting spins plus three on the last spin give five free spins. The study shares the Star threshold with retriggers. This is a sample rule, not a universal restriction. Define termination, trigger priority, nested returns, cap handling and execution limits before generalizing to cascades, respins, Hold & Spin, pick bonuses or other features.

[Grid Effects](../../plans/studio-features.md#slice-4-grid-effects-and-respins) adds a round program to the Features editor. A draft can activate Grid Effects or Free Spins. Grid actions run in author order before each evaluation. Mystery replaces each selected cell with an independent draw from the refill weights. A cascade removes the unheld positions of accepted wins, drops symbols within each reel and draws from those weights to fill the gaps. A respin redraws each unheld cell from the same weights for its configured number of repeats. Sticky and inactive cells stay in place and divide the reel into independent falling segments.

The owner explicitly reserved full visual programming for a separate brainstorm. Preserve stable behavior and event IDs, variable types, expression semantics and traces. Defer freeform node wiring, palettes, custom branching and subgraphs, visual expression authoring, breakpoint debugging and graph layout tools.
