# `@slotbench/scene`

Shared scene format, geometry, rest drawing (`drawScene`), reel cells and masks, prop contact pivots, and provisional symbols for Scenaria and Mechanaria.

## Exports

- **Default entry (`@slotbench/scene`)**: TypeScript source under the `@slotbench/source` condition for bundlers, and compiled ESM JavaScript with declaration files in `dist/` for Node.
- **Shared fixture (`@slotbench/scene/fixtures/*`)**: `pocket-table.json`, its reference image `reference.png`, and its fixture artwork used by both Scenaria and Mechanaria to guard rest drawing parity in CI.

## Runtime dependencies

Only `zod` (matching Scenaria's and Mechanaria's pinned version).
