import { expect, it } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  linesAuthoringJson,
  symbolReferences,
} from "./lines-draft";
import { orchardLines } from "./lines-starter";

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
