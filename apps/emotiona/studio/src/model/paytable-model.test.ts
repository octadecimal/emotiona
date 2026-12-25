import { expect, it } from "vitest";
import { resolveLines, resolveLinesMath } from "../round-contract/resolution";
import { createStudioDraft } from "./draft";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  linesAuthoringJson,
  resizeDraftDimensions,
} from "./lines-draft";
import { orchardLines } from "./lines-starter";
import {
  applyPayRow,
  decodePaytable,
  editPay,
  proposePayRow,
  readPayCell,
  setDefaultIncrement,
} from "./paytable-model";
import { editStops, toggleStopLock } from "./reel-edits";

const diamond4 = { symbolId: "diamond", count: 4 };
const diamond5 = { symbolId: "diamond", count: 5 };
const edit = {
  policy: "Locked",
  increment: "",
  amount: "25",
  min: "",
  max: "",
  preference: "amount",
} as const;

function diamondIn(draft: typeof orchardLines) {
  const diamond = draft.symbols.find(({ id }) => id === "diamond");
  if (!diamond) throw new Error("Missing Diamond fixture.");
  return diamond;
}

it("quantizes exactly and keeps the award the same across different line counts", async () => {
  expect(() => setDefaultIncrement(orchardLines, "0.0000001")).toThrow(
    "exactly representable",
  );
  expect(() => setDefaultIncrement(orchardLines, "0.15")).toThrow(
    "multiple of 0.15×",
  );
  const updated = editPay(orchardLines, diamond5, {
    ...edit,
    amount: "25.005",
    increment: "0.005",
  });
  const all = await resolveLines(linesAuthoringJson(updated));
  const one = await resolveLines(
    linesAuthoringJson({ ...updated, lines: updated.lines.slice(0, 1) }),
  );
  expect(all.snapshot.definition.lines).toHaveLength(5);
  expect(one.snapshot.definition.lines).toHaveLength(1);
  for (const snapshot of [all.snapshot, one.snapshot])
    expect(snapshot.definition.awards).toContainEqual({
      ...diamond5,
      amount: "25005000",
    });
});

it("preserves existing fine-grid awards and keeps policy-only edits outside math identity", async () => {
  const prior = decodeLinesDraft({
    ...orchardLines,
    awards: orchardLines.awards.map((award) =>
      award.symbolId === "diamond" && award.count === 5
        ? { ...award, multiplier: "25.000001" }
        : award,
    ),
  });
  const locked = editPay(prior, diamond4, { ...edit, amount: "5" });
  expect(readPayCell(locked, diamond5)).toMatchObject({
    amount: "25.000001",
    increment: "0.000001",
  });
  expect((await resolveLines(linesAuthoringJson(locked))).mathHash).toBe(
    (await resolveLines(linesAuthoringJson(prior))).mathHash,
  );
});

it("uses an exact common increment for tied matches and applies a preferred ratio within bounds", () => {
  const initial = editPay(orchardLines, diamond4, { ...edit, amount: "1" });
  const raisedTier = editPay(
    initial,
    { symbolId: "star", count: 4 },
    { ...edit, amount: "3.1" },
  );
  const tied = editPay(raisedTier, diamond4, {
    ...edit,
    policy: "Auto",
    increment: "0.25",
  });
  // Their shared 0.5× grid must clear Star's 3.1× award for four matches.
  const bounded = editPay(tied, diamond5, {
    ...edit,
    policy: "Bounded",
    min: "6",
    max: "10",
  });
  const proposal = proposePayRow(bounded, diamondIn(bounded), "Steep");
  expect(proposal.values).toEqual(
    new Map([
      [3, "3.5"],
      [4, "3.5"],
    ]),
  );
  expect(
    readPayCell(
      applyPayRow(bounded, "diamond", proposal.values ?? new Map()),
      diamond5,
    ),
  ).toMatchObject({
    amount: "10",
    policy: "Bounded",
    rule: { min: "6", max: "10" },
  });

  const preferred = editPay(orchardLines, diamond4, {
    ...edit,
    policy: "Preferred",
    preference: "ratio",
    amount: "4.25",
  });
  expect(
    proposePayRow(preferred, diamondIn(preferred), "Gentle").values,
  ).toEqual(
    new Map([
      [4, "4.3"],
      [5, "10"],
    ]),
  );
});

it("reports infeasible order between locked awards without creating a revision", () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  draft.edit("Lock Diamond", (value) =>
    editPay(value, diamond4, { ...edit, amount: "2" }),
  );
  const { value } = draft.revision.get();
  const result = proposePayRow(value, diamondIn(value), "Standard");
  expect(result.error).toContain("no feasible progression");
  expect(result.error).toContain("4-match lock");
  expect(result.error).toContain("tier order");
  expect(result.values).toBeUndefined();
  expect(draft.history.get().position).toBe(1);
  expect(readPayCell(value, diamond4)).toMatchObject({
    amount: "2",
    policy: "Locked",
  });
});

it("removes disabled matches from math and can remap an award with its settings", () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  draft.edit("Disable Star award", (value) =>
    editPay(
      value,
      { symbolId: "star", count: 4 },
      { ...edit, policy: "Disabled" },
    ),
  );
  draft.edit("Lock Diamond award", (value) =>
    editPay(value, diamond4, {
      ...edit,
      amount: "5.05",
      increment: "0.05",
      independent: true,
    }),
  );
  const locked = { reel: 0, stop: 0 };
  draft.edit("Lock Cherry stop", (value) => toggleStopLock(value, locked));
  const before = draft.revision.get().value;
  const { definition } = resolveLinesMath(linesAuthoringJson(before));
  expect(
    definition.awards.find(
      ({ symbolId, count }) => symbolId === "star" && count === 4,
    ),
  ).toBeUndefined();
  draft.edit("Remap Diamond to Star", (value) =>
    changeSymbolParticipation(value, "diamond", "delete", "star"),
  );
  expect(
    readPayCell(draft.revision.get().value, { symbolId: "star", count: 4 }),
  ).toMatchObject({
    amount: "5.05",
    policy: "Locked",
    increment: "0.05",
    rule: { independent: true },
  });
  expect(draft.revision.get().value.lockedStops).toEqual([locked]);
  draft.undo();
  expect(draft.revision.get().value).toBe(before);
  expect(readPayCell(before, { symbolId: "star", count: 4 })).toMatchObject({
    policy: "Disabled",
    rule: { previous: "3" },
  });

  const restored = editPay(
    before,
    { symbolId: "star", count: 4 },
    { ...edit, policy: "Auto" },
  );
  expect(readPayCell(restored, { symbolId: "star", count: 4 })).toMatchObject({
    amount: "3",
    policy: "Auto",
  });
  expect(applyPayRow(restored, "star", new Map())).toBe(restored);
});

// Equal awards from old drafts participate without authoring a rule.
it("keeps cross-symbol ties by default and lets a single award opt out through undo", async () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const lemon4 = { symbolId: "lemon", count: 4 };
  const lemonFit = () => {
    const { value } = draft.revision.get();
    const lemon = value.symbols.find(({ id }) => id === "lemon");
    if (!lemon) throw new Error("Missing Lemon fixture.");
    return proposePayRow(value, lemon, "Steep");
  };
  expect(lemonFit().values?.get(4)).toBeUndefined();
  const optOut = { ...edit, policy: "Auto", independent: true } as const;
  draft.edit("Allow independent award", (value) =>
    editPay(value, lemon4, optOut),
  );
  const independent = draft.revision.get().value;
  expect((await resolveLines(linesAuthoringJson(independent))).mathHash).toBe(
    (await resolveLines(linesAuthoringJson(orchardLines))).mathHash,
  );
  const { values } = lemonFit();
  expect(values?.get(4)).toBe("1");
  draft.edit("Apply row", (value) =>
    applyPayRow(value, "lemon", values ?? new Map()),
  );
  expect(readPayCell(draft.revision.get().value, lemon4).amount).toBe("1");
  draft.undo();
  expect(lemonFit().values?.get(4)).toBe("1");
  draft.undo();
  expect(lemonFit().values?.get(4)).toBeUndefined();
});

it("rejects a moving bound that crosses a tier or the next match award", () => {
  const bounded = { ...edit, policy: "Bounded" } as const;
  expect(() =>
    editPay(orchardLines, diamond4, { ...bounded, min: "2", max: "2.2" }),
  ).toThrow(/tier.*Star/iu);
  expect(() =>
    editPay(orchardLines, diamond4, { ...bounded, min: "26", max: "27" }),
  ).toThrow(/5 matches/iu);
  const lemon4 = { symbolId: "lemon", count: 4 };
  expect(() =>
    editPay(orchardLines, lemon4, { ...bounded, min: "0.9", max: "1.1" }),
  ).toThrow(/tie.*Cherry/iu);
  const raisedLemon5 = editPay(
    orchardLines,
    { symbolId: "lemon", count: 5 },
    { ...edit, amount: "3" },
  );
  expect(() =>
    editPay(raisedLemon5, lemon4, {
      ...bounded,
      min: "2.1",
      max: "2.2",
      independent: true,
    }),
  ).toThrow(/tier.*Bell/iu);
});

it("does not revise an implicit Auto or Disabled award when no settings change", () => {
  expect(editPay(orchardLines, diamond4, { ...edit, policy: "Auto" })).toBe(
    orchardLines,
  );
  expect(
    editPay(
      orchardLines,
      { symbolId: "diamond", count: 1 },
      {
        ...edit,
        policy: "Disabled",
      },
    ),
  ).toBe(orchardLines);
});

it("rejects a row application that breaks a tie, a lock, or the increment", () => {
  expect(() => applyPayRow(orchardLines, "lemon", new Map([[4, "1"]]))).toThrow(
    /tie/iu,
  );
  const locked = editPay(orchardLines, diamond5, edit);
  expect(() => applyPayRow(locked, "diamond", new Map([[5, "26"]]))).toThrow(
    /locked/iu,
  );
  expect(() =>
    applyPayRow(orchardLines, "diamond", new Map([[5, "25.05"]])),
  ).toThrow(/multiple/iu);
  expect(applyPayRow(orchardLines, "diamond", new Map([[5, "25"]]))).toBe(
    orchardLines,
  );
});

it("preserves pay rules and stop locks across interleaved edits and undo", () => {
  const draft = createStudioDraft(orchardLines, decodeLinesDraft, "base");
  const locked = { reel: 0, stop: 2 };
  const source = { reel: 0, stop: 0 };
  const target = { reel: 0, stop: 1 };

  draft.edit("Lock Diamond stop", (value) => toggleStopLock(value, locked));
  draft.edit("Lock Diamond award", (value) =>
    editPay(value, diamond4, {
      ...edit,
      amount: "5.05",
      increment: "0.05",
      independent: true,
    }),
  );
  const current = () => draft.revision.get().value;
  expect(current().lockedStops).toEqual([locked]);
  expect(readPayCell(current(), diamond4)).toMatchObject({
    amount: "5.05",
    policy: "Locked",
    increment: "0.05",
    rule: { independent: true },
  });
  draft.edit("Swap two unlocked stops", (value) =>
    editStops(value, "swap", source, target),
  );
  expect(current().strips[0]?.slice(0, 3)).toEqual([
    "bell",
    "cherry",
    "diamond",
  ]);
  expect(current().lockedStops).toEqual([locked]);
  expect(readPayCell(current(), diamond4)).toMatchObject({
    amount: "5.05",
    policy: "Locked",
    increment: "0.05",
    rule: { independent: true },
  });
  draft.undo();
  expect(current().strips[0]?.slice(0, 3)).toEqual([
    "cherry",
    "bell",
    "diamond",
  ]);
  expect(current().lockedStops).toEqual([locked]);
  expect(readPayCell(current(), diamond4).policy).toBe("Locked");
  draft.undo();
  expect(readPayCell(current(), diamond4)).toMatchObject({
    amount: "5",
    policy: "Auto",
  });
  expect(current().lockedStops).toEqual([locked]);
});

it("keeps a dormant match on disable but removes its settings on delete", () => {
  const before = editPay(orchardLines, diamond4, {
    ...edit,
    policy: "Disabled",
  });
  const disabled = decodeLinesDraft(
    changeSymbolParticipation(before, "diamond", "disable", "star"),
  );
  const enabled = decodeLinesDraft({
    ...disabled,
    symbols: disabled.symbols.map((symbol) =>
      symbol.id === "diamond" ? { ...symbol, enabled: true } : symbol,
    ),
  });
  expect(readPayCell(enabled, diamond4).rule?.previous).toBe("5");
  const deleted = decodeLinesDraft(
    changeSymbolParticipation(disabled, "diamond", "delete", ""),
  );
  expect(
    deleted.paytable?.rules.some((rule) => rule.symbolId === "diamond"),
  ).toBe(false);
});

it("supports up to 8-reel match counts and up to 1024 paytable rules while keeping 5-reel default compatibility", () => {
  const wide = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
    reels: 8,
    rows: 4,
  });
  const diamond8 = { symbolId: "diamond", count: 8 };
  const edited = editPay(wide, diamond8, {
    ...edit,
    amount: "100",
  });
  expect(readPayCell(edited, diamond8)).toMatchObject({
    amount: "100",
    policy: "Locked",
  });
  expect(
    decodePaytable(edited.paytable, edited).rules.find(
      (rule) => rule.symbolId === "diamond" && rule.count === 8,
    ),
  ).toMatchObject({ policy: "Locked", count: 8 });
  // Out-of-bounds match count (> reels) is rejected
  expect(() =>
    decodePaytable(
      {
        increment: "0.1",
        rules: [{ symbolId: "diamond", count: 9, policy: "Disabled" }],
      },
      edited,
    ),
  ).toThrow(/invalid paytable cell/iu);
  // Default 5-reel draft still rejects count 6
  expect(() =>
    decodePaytable(
      {
        increment: "0.1",
        rules: [{ symbolId: "diamond", count: 6, policy: "Disabled" }],
      },
      orchardLines,
    ),
  ).toThrow(/invalid paytable cell/iu);
});
