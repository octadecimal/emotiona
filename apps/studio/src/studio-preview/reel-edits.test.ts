import { expect, it } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  linesAuthoringJson,
} from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { editStops, toggleStopLock } from "./reel-edits";

it("validates authoring locks without changing executable identity", async () => {
  const value = decodeLinesDraft(orchardLines);
  const position = { reel: 0, stop: 2 };
  const locked = decodeLinesDraft(toggleStopLock(value, position));
  expect(locked.lockedStops).toEqual([position]);
  const original = await resolveLines(linesAuthoringJson(value));
  expect((await resolveLines(linesAuthoringJson(locked))).mathHash).toBe(
    original.mathHash,
  );
  expect(() =>
    decodeLinesDraft({ ...value, lockedStops: [position, position] }),
  ).toThrow("unique");
  expect(() =>
    decodeLinesDraft({ ...value, lockedStops: [{ reel: 0, stop: 10 }] }),
  ).toThrow();
  expect(() =>
    changeSymbolParticipation(locked, "diamond", "delete", "star"),
  ).toThrow("Unlock");
});

it("prevents moves across a lock, supports copying from a lock and groups a move into one revision", () => {
  const value = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(value, decodeLinesDraft, "base");
  const from = { reel: 0, stop: 1 };
  const to = { reel: 0, stop: 4 };
  const lock = { reel: 0, stop: 2 };
  const locked = decodeLinesDraft(toggleStopLock(value, lock));

  expect(() => editStops(locked, "move", from, to)).toThrow("Unlock");
  expect(() => editStops(locked, "swap", lock, to)).toThrow("Unlock");
  expect(
    editStops(locked, "copy", lock, { reel: 1, stop: 0 }).strips[1]?.[0],
  ).toBe("diamond");
  expect(() => editStops(value, "move", from, { reel: 1, stop: 4 })).toThrow(
    "Choose a second stop on reel 1.",
  );
  expect(() =>
    draft.edit("Wrong stop", (current) =>
      editStops(current, "copy", from, { reel: 0, stop: -1 }),
    ),
  ).toThrow("existing reel");
  expect(draft.history.get().position).toBe(0);

  draft.edit("Move stop", (current) => editStops(current, "move", from, to));
  expect(draft.revision.get().value.strips[0]?.slice(0, 5)).toEqual([
    "cherry",
    "diamond",
    "lemon",
    "cherry",
    "bell",
  ]);
  expect(draft.history.get().position).toBe(1);
  draft.undo();
  expect(draft.revision.get().value).toBe(value);
  draft.redo();
  expect(draft.revision.get().value.strips[0]?.[4]).toBe("bell");
});
