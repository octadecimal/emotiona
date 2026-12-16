import { expect, it } from "vitest";
import { resolveLines, resolveLinesMath } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  linesAuthoringJson,
  symbolReferences,
} from "./lines-draft";
import { orchardLines } from "./lines-starter";

it("keeps a disabled duplicate in history without changing executable Lines", () => {
  const starter = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(starter, decodeLinesDraft, "base");
  const copy = { id: "copy", rows: [1, 1, 1, 1, 1], enabled: false };
  draft.edit("Duplicate line", (value) => ({
    ...value,
    lines: [...value.lines, copy],
  }));
  const duplicated = draft.revision.get().value;
  expect(duplicated.lines.at(-1)).toEqual(copy);
  expect(linesAuthoringJson(duplicated)).toEqual(linesAuthoringJson(starter));
  expect(() =>
    draft.edit("Enable duplicate", (value) => ({
      ...value,
      lines: value.lines.map((line) =>
        line.id === copy.id ? { ...line, enabled: true } : line,
      ),
    })),
  ).toThrow();
  expect(draft.history.get().position).toBe(1);
  draft.undo();
  expect(draft.revision.get().value).toBe(starter);
  draft.redo();
  expect(draft.revision.get().value).toBe(duplicated);
});

it("validates the geometry and ID of inactive paths and allows all lines to be disabled", () => {
  const lines = orchardLines.lines.map((line) => ({ ...line, enabled: false }));
  const draft = decodeLinesDraft({ ...orchardLines, lines });
  expect(resolveLinesMath(linesAuthoringJson(draft)).definition.lines).toEqual(
    [],
  );
  const invalid = [
    { id: "missing-row", rows: [0, 0, 0, 0] },
    { id: "out-of-range", rows: [0, 0, 0, 0, 3] },
    { id: "middle", rows: [0, 1, 2, 2, 2] },
    { id: "bad id", rows: [0, 0, 0, 0, 0] },
  ];
  for (const line of invalid) {
    expect(() =>
      decodeLinesDraft({
        ...draft,
        lines: [...lines, { ...line, enabled: false }],
      }),
    ).toThrow();
  }
});

it("preserves exact Lines identity when Diamond's presentation and fit settings change", async () => {
  const starter = decodeLinesDraft(orchardLines);
  const updated = decodeLinesDraft({
    ...starter,
    symbols: starter.symbols.map((symbol) =>
      symbol.id === "diamond"
        ? {
            ...symbol,
            name: "Sapphire",
            icon: "🔷",
            tier: "High",
            groups: ["Classic", "Top pays", "Blue"],
            weight: { ...symbol.weight, value: 9, policy: "Locked" },
          }
        : symbol,
    ),
  });
  const startingMath = await resolveLines(linesAuthoringJson(starter));
  const renamedMath = await resolveLines(linesAuthoringJson(updated));
  expect(startingMath.snapshot.definition.strips).toHaveLength(5);
  expect(renamedMath.mathHash).toBe(startingMath.mathHash);
  expect(renamedMath.snapshot.definition.awards).toContainEqual({
    symbolId: "diamond",
    count: 5,
    amount: "25000000",
  });
  expect(updated.symbols.find(({ id }) => id === "diamond")).toMatchObject({
    name: "Sapphire",
    groups: ["Classic", "Top pays", "Blue"],
  });
});

it("rejects orphaned stops and remaps them with awards in a single undoable revision", async () => {
  const starter = decodeLinesDraft(orchardLines);
  const initialHash = (await resolveLines(linesAuthoringJson(starter)))
    .mathHash;
  const draft = createStudioDraft(starter, decodeLinesDraft, "base");
  const selection = { kind: "symbol", id: "diamond" };
  draft.select(selection);
  expect(() =>
    draft.edit("Remove symbol", (value) => ({
      ...value,
      symbols: value.symbols.filter(({ id }) => id !== "diamond"),
    })),
  ).toThrow("invalid strip");
  expect(() =>
    draft.edit("Delete Diamond", (value) =>
      changeSymbolParticipation(value, "diamond", "delete", ""),
    ),
  ).toThrow("Choose an enabled replacement");
  expect(draft.history.get().position).toBe(0);
  expect(draft.dirty.get()).toBe(false);

  draft.edit("Delete Diamond", (value) =>
    changeSymbolParticipation(value, "diamond", "delete", "star"),
  );
  const updated = draft.revision.get().value;
  expect(symbolReferences(updated, "diamond")).toEqual({
    stops: [[], [], [], [], []],
    awards: [],
    stopCount: 0,
  });
  expect(symbolReferences(updated, "star")).toMatchObject({
    stopCount: 10,
    awards: [
      { count: 3, multiplier: "0.5" },
      { count: 4, multiplier: "3" },
      { count: 5, multiplier: "10" },
    ],
  });
  expect((await resolveLines(linesAuthoringJson(updated))).mathHash).not.toBe(
    initialHash,
  );
  draft.undo();
  expect(draft.revision.get().value).toBe(starter);
  expect(draft.selection.get()).toEqual(selection);
  expect(draft.mode.get()).toBe("base");
  draft.redo();
  expect(draft.revision.get().value).toBe(updated);
});
