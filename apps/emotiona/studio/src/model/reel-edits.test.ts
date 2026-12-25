import { expect, it } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import { fraction } from "../round-contract/allocation-fraction";
import { editMix } from "./live-mix";
import { starterMix } from "./live-mix-starter";
import { createStudioDraft } from "./draft";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  linesAuthoringJson,
} from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { changeStop, editStops, toggleStopLock } from "./reel-edits";
import { resizeReels, setReelConstraints } from "./reel-constraints";
import { findOnReel, reelViewing, stopSelection } from "./reel-viewing";

it("keeps locks on their stops when inserting and removing before them", () => {
  const initial = decodeLinesDraft({
    ...orchardLines,
    lockedStops: [
      { reel: 0, stop: 2 },
      { reel: 1, stop: 2 },
    ],
  });
  const position = { reel: 0, stop: 1 };
  const inserted = changeStop(initial, position, {
    kind: "insert",
    side: "above",
  });
  expect(inserted.strips[0]?.slice(0, 4)).toEqual([
    "cherry",
    "bell",
    "bell",
    "diamond",
  ]);
  expect(inserted.lockedStops).toEqual([
    { reel: 0, stop: 3 },
    { reel: 1, stop: 2 },
  ]);
  expect(() =>
    changeStop(inserted, { reel: 0, stop: 3 }, { kind: "remove" }),
  ).toThrow(/Unlock the stop/u);
  expect(changeStop(inserted, position, { kind: "remove" })).toEqual(initial);
  const constrained = setReelConstraints(initial, {
    reel: 0,
    counts: [{ symbolId: "bell", count: 2 }],
  });
  expect(() =>
    changeStop(constrained, position, { kind: "insert", side: "below" }),
  ).toThrow(/Unlock the Bell count/u);
});

it("preserves reel constraints and payout mix across Target edits, undo, and reel resizing", () => {
  const initial = decodeLinesDraft(
    resizeReels(
      {
        ...orchardLines,
        lockedStops: [{ reel: 0, stop: 2 }],
        reelConstraints: [
          {
            reel: 0,
            min: 3,
            max: 10,
            counts: [{ symbolId: "diamond", count: 1 }],
          },
        ],
      },
      new Map([[0, 6]]),
      "cherry",
    ),
  );
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const editedMix = editMix(
    starterMix,
    { range: 1, payout: 2_000_000n },
    "chance",
    fraction(8n, 100n),
  );
  draft.edit("Adjust 2× target", (value) => ({ ...value, targets: editedMix }));
  const edited = draft.revision.get().value;
  expect(edited).toMatchObject({
    targets: editedMix,
    strips: initial.strips,
    lockedStops: initial.lockedStops,
    reelConstraints: initial.reelConstraints,
  });
  draft.undo();
  expect(draft.revision.get().value).toEqual(initial);
  expect(draft.revision.get().value.targets).toMatchObject(starterMix);
  draft.redo();

  expect(() =>
    draft.edit("Add a Diamond", (value) =>
      resizeReels(value, new Map([[0, 7]]), "diamond"),
    ),
  ).toThrow(/Diamond/u);
  draft.edit("Extend reel 1", (value) =>
    resizeReels(value, new Map([[0, 7]]), "cherry"),
  );
  const resized = draft.revision.get().value;
  expect(resized.strips.map((strip) => strip.length)).toEqual([
    7, 10, 10, 10, 10,
  ]);
  expect(resized.strips[0]?.[2]).toBe("diamond");
  expect(resized.targets).toEqual(edited.targets);
});

it("loads independent length bounds and enforces count locks on copies and symbol remaps", () => {
  const constraints = [
    {
      reel: 0,
      min: 2,
      max: 10,
      fixed: 10,
      counts: [{ symbolId: "diamond", count: 1 }],
    },
  ];
  const value = decodeLinesDraft({
    ...orchardLines,
    reelConstraints: constraints,
  });
  expect(value).toMatchObject({ reelConstraints: constraints });
  expect(() =>
    decodeLinesDraft({
      ...orchardLines,
      reelConstraints: [{ reel: 0, min: 11, counts: [] }],
    }),
  ).toThrow(/reel 1/i);
  expect(() =>
    editStops(value, "copy", { reel: 1, stop: 0 }, { reel: 0, stop: 2 }),
  ).toThrow(/Diamond/i);
  expect(() =>
    changeSymbolParticipation(value, "lemon", "delete", "diamond"),
  ).toThrow(/Diamond/i);
});

it("finds a Diamond on another reel when the current reel has only the selected occurrence", () => {
  const draft = createStudioDraft(
    decodeLinesDraft(orchardLines),
    decodeLinesDraft,
    "base",
  );
  draft.select(stopSelection({ reel: 0, stop: 2 }));
  const view = reelViewing(draft);
  view.shift(0, 1);
  expect(findOnReel(draft, "diamond")).toEqual(
    stopSelection({ reel: 1, stop: 1 }),
  );
  expect(view.activeReel.get()).toBe(1);
});

it("clears the armed tool when history moves away from its revision", () => {
  const draft = createStudioDraft(
    decodeLinesDraft(orchardLines),
    decodeLinesDraft,
    "base",
  );
  const from = { reel: 0, stop: 2 };
  draft.edit("Lock stop", (value) => toggleStopLock(value, from));
  const view = reelViewing(draft);
  view.tool.set({ action: "copy", from, revision: draft.revision.get().id });
  draft.undo();
  draft.redo();
  expect(view.tool.get()).toBeNull();
});

it("rejects a conflicting bank resize atomically and keeps constraints out of math identity", async () => {
  const initial = decodeLinesDraft(orchardLines);
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const end = { reel: 1, stop: 9 };
  draft.edit("Lock end", (value) => toggleStopLock(value, end));
  draft.edit("Lock Diamond count", (value) =>
    setReelConstraints(value, {
      reel: 0,
      min: 2,
      max: 12,
      counts: [{ symbolId: "diamond", count: 1 }],
    }),
  );
  const locked = draft.revision.get();
  const mathHash = async (value: typeof initial) =>
    (await resolveLines(linesAuthoringJson(value))).mathHash;
  expect(await mathHash(locked.value)).toBe(await mathHash(initial));
  expect(() =>
    draft.edit("Resize bank", (value) =>
      resizeReels(
        value,
        new Map([
          [0, 6],
          [1, 9],
        ]),
        "cherry",
      ),
    ),
  ).toThrow("Unlock reel 2, stop 10");
  expect(() => resizeReels(locked.value, new Map([[0, 2]]), "cherry")).toThrow(
    /Diamond/,
  );
  expect(() =>
    resizeReels(locked.value, new Map([[0, 11]]), "diamond"),
  ).toThrow(/Diamond/);
  expect(() => resizeReels(locked.value, new Map([[0, 13]]), "cherry")).toThrow(
    /2 to 12/,
  );
  expect(draft.revision.get()).toBe(locked);
  expect(draft.history.get().position).toBe(2);

  draft.recordEstimate(locked);
  draft.edit("Resize reel 1", (value) =>
    resizeReels(value, new Map([[0, 6]]), "cherry"),
  );
  expect(draft.revision.get().value.strips[0]).toEqual(
    initial.strips[0]?.slice(0, 6),
  );
  expect(draft.revision.get().value.lockedStops).toEqual([end]);
  expect(draft.estimatesStale.get()).toBe(true);
  expect(await mathHash(draft.revision.get().value)).not.toBe(
    await mathHash(initial),
  );
  draft.undo();
  expect(draft.revision.get()).toBe(locked);
  expect(draft.estimatesStale.get()).toBe(false);
});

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

it("visits every matching stop across the bank before repeating", () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  draft.edit("Add Diamond", (value) =>
    editStops(value, "copy", { reel: 0, stop: 2 }, { reel: 0, stop: 3 }),
  );
  draft.select(stopSelection({ reel: 0, stop: 2 }));
  const matches = draft.revision
    .get()
    .value.strips.flatMap((strip, reel) =>
      strip.flatMap((symbol, stop) =>
        symbol === "diamond" ? [stopSelection({ reel, stop })] : [],
      ),
    );
  for (const expected of [...matches.slice(1), matches[0]]) {
    const next = findOnReel(draft, "diamond");
    expect(next).toEqual(expected);
    draft.select(next ?? null);
  }
});

it("does not reselect a removed stop after growing the reel", () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  reelViewing(draft);
  draft.select(stopSelection({ reel: 0, stop: 9 }));
  for (const length of [6, 10]) {
    draft.edit("Resize", (value) =>
      resizeReels(value, new Map([[0, length]]), "cherry"),
    );
    expect(draft.selection.get()).toBeNull();
  }
});

it("keeps all-zero weights dormant after a cyclic symbol remap", () => {
  const initial = decodeLinesDraft({
    ...orchardLines,
    source: "independent",
    cellWeights: orchardLines.symbols.map(({ id }) => [
      id,
      id === "cherry" ? 30 : 0,
    ]),
  });
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const remap = (value: typeof initial) =>
    changeSymbolParticipation(value, "cherry", "disable", "bell");
  expect(() => draft.edit("Disable Cherry", remap)).toThrow(
    /only symbol with a cell weight above 0/u,
  );
  draft.edit("Use cyclic strips", (value) => ({ ...value, source: "cyclic" }));
  draft.edit("Disable Cherry", remap);
  const remapped = draft.revision.get().value;
  expect(remapped.strips[0]?.[0]).toBe("bell");
  expect(remapped.cellWeights).toHaveLength(initial.symbols.length - 1);
  expect(remapped.cellWeights).toEqual(
    initial.cellWeights?.filter(([id]) => id !== "cherry"),
  );
  expect(() =>
    decodeLinesDraft({ ...remapped, source: "independent" }),
  ).toThrow(/positive independent weight/);
  draft.undo();
  expect(draft.revision.get().value.cellWeights).toEqual(initial.cellWeights);
});
