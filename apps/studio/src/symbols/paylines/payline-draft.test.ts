import { describe, expect, it } from "vitest";
import {
  availableTemplates,
  createPaylineDraft,
  editPaylines,
  undoPaylines,
  validatePaylines,
} from "./payline-draft";
import type { PaylineAction, PaylineHistory } from "./payline-draft";

const bounds = { maxColumns: 8, maxRows: 8, maxCells: 40, maxLines: 64 };
const starter = createPaylineDraft({ columns: 5, rows: 3 }, bounds, [
  { id: "cherry-5", mode: "lines", minCount: 5, award: 720 },
  { id: "cherry-3", mode: "lines", minCount: 3, award: 200 },
  { id: "bell-12", mode: "any-pays", minCount: 12, award: 500 },
]);
const initial = { draft: starter, past: [] };
const change = (
  action: PaylineAction,
  history: PaylineHistory<(typeof starter.tiers)[number]> = initial,
) => editPaylines(history, action, bounds).history;

describe("payline draft", () => {
  it("starts on the fourth path in the exact study order", () => {
    expect(
      starter.paths.map(({ rows }) =>
        rows.map((row) => (row ?? -1) + 1).join(""),
      ),
    ).toEqual(
      "22222 11111 33333 12321 32123 11233 33211 21112 23332 12221 32223 22122 22322 12121 32323 21212 23232 13131 31313 12333 32111 11123 33321 13231 31213".split(
        " ",
      ),
    );
    expect(starter.selectedId).toBe(starter.paths[3]?.id);
    expect(validatePaylines(starter, bounds).paths).toHaveLength(25);
    const straight = change({
      type: "replace-template",
      templateId: "straight",
    });
    expect(straight.draft.paths.map(({ rows }) => rows)).toEqual([
      [1, 1, 1, 1, 1],
      [0, 0, 0, 0, 0],
      [2, 2, 2, 2, 2],
    ]);
  });

  it("undos direction independently and keeps template edit state about paths and dimensions", () => {
    const direction: PaylineAction = { type: "direction", direction: "both" };
    const onlyDirection = change(direction);
    expect(onlyDirection.draft.edited).toBe(false);
    expect(undoPaylines(onlyDirection).draft).toBe(starter);
    const cell = change({ type: "set-row", column: 0, row: 1 });
    expect(cell.draft.paths[3]?.rows).toEqual([1, 1, 2, 1, 0]);
    expect(cell.draft.edited).toBe(true);
    const both = change(direction, cell);
    expect(undoPaylines(both).draft).toBe(cell.draft);
    expect(undoPaylines(undoPaylines(both)).draft).toBe(starter);
  });

  it("allows line 26 and reports duplicate line numbers and last-line protection", () => {
    expect(change({ type: "add" }).draft.paths).toHaveLength(26);
    const selected = change({ type: "select", id: starter.paths[1]?.id ?? "" });
    expect(selected.past).toHaveLength(0);
    let duplicate = selected;
    for (let column = 0; column < 5; column++) {
      duplicate = change({ type: "set-row", column, row: 1 }, duplicate);
    }
    expect(validatePaylines(duplicate.draft, bounds)).toMatchObject({
      paths: null,
      issues: [{ code: "duplicate", lineNumbers: [1, 2] }],
    });
    const oneRow = change({
      type: "resize",
      dimensions: { columns: 5, rows: 1 },
      mode: "lines",
    });
    const single = change(
      { type: "replace-template", templateId: "straight" },
      oneRow,
    );
    expect(single.draft.paths.map(({ rows }) => rows)).toEqual([
      [0, 0, 0, 0, 0],
    ]);
    for (const [action, reason] of [
      ["add", "exhausted"],
      ["remove", "last-line"],
    ] as const) {
      expect(editPaylines(single, { type: action }, bounds)).toMatchObject({
        history: single,
        error: reason,
      });
    }
  });

  it("resizes at top left for either direction, preserves tiers and exposes repair requirements", () => {
    const rtl = change({ type: "direction", direction: "right-to-left" });
    const smaller = editPaylines(
      rtl,
      { type: "resize", dimensions: { columns: 4, rows: 2 }, mode: "lines" },
      bounds,
    );
    expect(smaller.affectedTierIds).toEqual(["cherry-5", "bell-12"]);
    expect(smaller.history.draft.paths[3]?.rows).toEqual([0, 1, 2, 1]);
    expect(smaller.history.draft.tiers).toBe(starter.tiers);
    const shrunk = validatePaylines(smaller.history.draft, bounds);
    expect(shrunk.paths).toBeNull();
    expect(shrunk.issues).toContainEqual({
      code: "row",
      lineNumber: 4,
      column: 2,
      row: 2,
    });
    const larger = change(
      { type: "resize", dimensions: { columns: 6, rows: 5 }, mode: "lines" },
      smaller.history,
    );
    expect(larger.draft.paths[3]?.rows).toEqual([0, 1, 2, 1, null, null]);
    const expanded = validatePaylines(larger.draft, bounds);
    expect(expanded.paths).toBeNull();
    expect(expanded.issues).toContainEqual({
      code: "missing",
      lineNumber: 4,
      column: 4,
    });
    expect(undoPaylines(larger).draft).toBe(smaller.history.draft);
    expect(undoPaylines(undoPaylines(larger)).draft).toBe(rtl.draft);
  });

  it("supports a 2×3 Any Pays grid while keeping dormant Lines repairable", () => {
    const dimensions = { columns: 2, rows: 3 };
    expect(
      editPaylines(
        initial,
        { type: "resize", dimensions, mode: "lines" },
        bounds,
      ).error,
    ).toBe("lines-minimum");
    const result = editPaylines(
      initial,
      { type: "resize", dimensions, mode: "any-pays" },
      bounds,
    );
    expect(result.history.draft.paths[3]?.rows).toEqual([0, 1]);
    expect(result.affectedTierIds).toEqual(["cherry-5", "cherry-3", "bell-12"]);
    const dormant = validatePaylines(result.history.draft, bounds);
    expect(dormant.paths).toBeNull();
    expect(dormant.issues).toContainEqual({ code: "lines-minimum" });
    expect(undoPaylines(result.history).draft).toBe(starter);
    expect(
      editPaylines(
        initial,
        {
          type: "resize",
          dimensions: { columns: 2, rows: 1 },
          mode: "any-pays",
        },
        bounds,
      ).error,
    ).toBe("any-pays-minimum");
  });

  it("enforces host limits and copies compatible templates with reversible origin", () => {
    expect(
      availableTemplates(
        { columns: 5, rows: 3 },
        { ...bounds, maxLines: 9 },
      ).map(({ id }) => id),
    ).toEqual(["straight"]);
    expect(
      availableTemplates({ columns: 6, rows: 5 }, bounds).map(({ id }) => id),
    ).toEqual(["straight"]);
    expect(
      editPaylines(
        initial,
        { type: "resize", dimensions: { columns: 8, rows: 6 }, mode: "lines" },
        bounds,
      ).error,
    ).toBe("cell-limit");
    expect(
      editPaylines(
        initial,
        { type: "resize", dimensions: { columns: 9, rows: 3 }, mode: "lines" },
        bounds,
      ).error,
    ).toBe("dimension-limit");
    expect(
      editPaylines(initial, { type: "add" }, { ...bounds, maxLines: 25 }).error,
    ).toBe("line-limit");
    const template = change({
      type: "replace-template",
      templateId: "essentials",
    });
    expect(template.draft.origin).toEqual({
      id: "essentials",
      label: "Essentials · 10 lines",
    });
    expect(template.draft.paths.map(({ rows }) => rows)).toEqual(
      starter.paths.slice(0, 10).map(({ rows }) => rows),
    );
    expect(template.draft.paths[0]?.rows).not.toBe(starter.paths[0]?.rows);
    expect(template.draft.edited).toBe(false);
    const removed = change({ type: "remove" }, template);
    expect(removed.draft.edited).toBe(true);
    expect(undoPaylines(undoPaylines(removed)).draft).toBe(starter);
  });

  it("fills the supported 8×5 grid with 64 unique paths and refuses a 65th", () => {
    let history: PaylineHistory = {
      draft: createPaylineDraft({ columns: 8, rows: 5 }, bounds),
      past: [],
    };
    for (let index = history.draft.paths.length; index < 64; index++) {
      history = editPaylines(history, { type: "add" }, bounds).history;
    }
    expect(validatePaylines(history.draft, bounds).paths).toHaveLength(64);
    expect(editPaylines(history, { type: "add" }, bounds)).toMatchObject({
      history,
      error: "line-limit",
    });
  });
});
