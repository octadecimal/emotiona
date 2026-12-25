import { describe, expect, it } from "vitest";
import {
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
} from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { overrideSection } from "../model/mode-overrides";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { editPay, readPayCell } from "../model/paytable-model";
import type { PayPolicy } from "../model/paytable-model";
import { awardEdits, changesOnly, planAwards } from "./award-edit";
import type { AwardEdit } from "./contract";
import { describeGame } from "./describe-game";
import { checkChoice, checkEdit, choiceLabel } from "./exact-check";
import type { CheckInput, EditOutcome } from "./exact-check";
import { readReply } from "./validate";

/** The references a request for this draft would give its symbols. */
const refs = (draft: LinesDraft) => describeGame(draft, null).symbolIds;

/** The reference of a symbol by its draft ID. */
function ref(draft: LinesDraft, id: string) {
  for (const [key, value] of refs(draft)) if (value === id) return key;
  throw new Error(`No symbol ${id}.`);
}

function edit(
  draft: LinesDraft,
  id: string,
  count: number,
  award: string,
  mode: AwardEdit["mode"] = null,
): AwardEdit {
  return { symbol: ref(draft, id), count, award, mode };
}

function check(message: string, patch: Partial<CheckInput> = {}): EditOutcome {
  const draft = patch.draft ?? orchardLines;
  return checkEdit({
    message,
    edits: [edit(draft, "cherry", 5, "10")],
    draft,
    symbolIds: refs(draft),
    pendingEdit: false,
    changed: false,
    ...patch,
  });
}

function reasons(outcome: EditOutcome) {
  if (outcome.kind !== "proposal")
    throw new Error(`Expected a proposal, not ${outcome.kind}.`);
  return outcome.reasons.map(({ text }) => text);
}

const award = (draft: LinesDraft, symbolId: string, count: number) =>
  readPayCell(draft, { symbolId, count });

/** Gives symbols other names, and switches some off. */
function renamed(
  names: Readonly<Record<string, string>>,
  disabled: readonly string[] = [],
): LinesDraft {
  return {
    ...orchardLines,
    symbols: orchardLines.symbols.map((symbol): LinesSymbol => ({
      ...symbol,
      name: names[symbol.id] ?? symbol.name,
      enabled: !disabled.includes(symbol.id),
    })),
    ...(disabled.length > 0 && {
      awards: orchardLines.awards.filter(
        ({ symbolId }) => !disabled.includes(symbolId),
      ),
      strips: orchardLines.strips.map((strip) =>
        strip.filter((id) => !disabled.includes(id)),
      ),
    }),
  };
}

function ruled(policy: PayPolicy): LinesDraft {
  return editPay(
    orchardLines,
    { symbolId: "cherry", count: 5 },
    {
      policy,
      increment: "",
      amount: "1",
      min: "0.5",
      max: "20",
      preference: "amount",
    },
  );
}

/** Chance of five cherries on one line of cyclic strips, by counting stops. */
const fiveCherries = orchardLines.strips.reduce(
  (chance, strip) =>
    (chance * strip.filter((id) => id === "cherry").length) / strip.length,
  1,
);

describe("the forms that apply at once", () => {
  it.each([
    "make 5 cherries pay 10x",
    "Make 5 Cherries pay 10X",
    "set 5 × cherry to 10×",
    "set 5 cherries to 10",
    "change 5 cherry to 10",
    "5 cherries pay 10x",
    "5x cherry pays 10",
    "5× cherry pays 10.0",
    "5 x cherry to 10.00x",
    "  set 5  cherries to 10\n",
  ])("applies %j", (message) => {
    expect(check(message).kind).toBe("apply");
  });

  it("locks the award as the slider does and keeps the rest", () => {
    const outcome = check("make 5 cherries pay 10x");
    if (outcome.kind !== "apply") throw new Error(outcome.kind);
    expect(award(outcome.draft, "cherry", 5)).toMatchObject({
      amount: "10",
      policy: "Locked",
    });
    expect(outcome.label).toBe("Edit Cherry · 5 matches");
    expect(outcome.changes).toEqual([
      {
        symbolId: "cherry",
        symbol: "Cherry",
        count: 5,
        modeId: "base",
        before: { award: "1", policy: "Auto" },
        after: { award: "10", policy: "Locked" },
      },
    ]);
    const others = (draft: LinesDraft) =>
      draft.awards
        .filter(({ symbolId, count }) => symbolId !== "cherry" || count !== 5)
        .map((item) => `${item.symbolId} ${item.count} ${item.multiplier}`)
        .sort();
    expect(others(outcome.draft)).toEqual(others(orchardLines));
    expect(outcome.draft.strips).toBe(orchardLines.strips);
    expect(() => decodeLinesDraft(outcome.draft)).not.toThrow();
  });

  it("gives Studio's instant figures before and after", () => {
    const outcome = check("make 5 cherries pay 10x");
    if (outcome.kind !== "apply") throw new Error(outcome.kind);
    const { before, after } = outcome.figures;
    if (!before || !after) throw new Error("Expected figures.");
    // Nine more times the wager, on each of the lines.
    const added = 9 * orchardLines.lines.length * fiveCherries;
    expect(after.rtp - before.rtp).toBeCloseTo(added, 3);
    expect(after.hitRate).toBe(before.hitRate);
  });

  it("has no figures for a game Studio can't measure", () => {
    const draft: LinesDraft = {
      ...orchardLines,
      dimensions: { reels: 5, rows: 4 },
    };
    const outcome = check("make 5 cherries pay 10x", { draft });
    if (outcome.kind !== "apply") throw new Error(outcome.kind);
    expect(outcome.figures).toEqual({ before: null, after: null });
  });
});

describe("a message that is not the form", () => {
  it.each([
    "don't make 5 cherries pay 10x",
    "what if 5 cherries pay 10x",
    "make 5 cherries pay about 10x",
    "make 5 cherries pay 10x more",
    "make 5 cherries pay more",
    "make 5 cherries pay 10x?",
    "make 5 cherries pay 10x.",
    "make 5 cherries pay 10x please",
    "rename cherry to plum",
    "make cherries pay 10x",
    "make five cherries pay 10x",
    "make 5 cherries pay ten",
    "make 05 cherries pay 10x",
    "make 5 cherries pay 010x",
    "make 5 cherries pay +10x",
    "make 5 cherries pay -10x",
    "make 5 cherries pay x10",
    "make 5 cherries pay 10,0x",
    "make 5 cherries pay 1,000",
    "make 5 cherries pay 1e1",
    "make 5 cherries pay 10 x",
    "make 5 cherries pay 10.",
    "make ５ cherries pay 10x",
    "make ⁵ cherries pay 10x",
    "make 5 cherries pay １０x",
    "make 5 cherries pay\u00a010x",
    "make 5 cherries pay 1\u200b0x",
    "make 5 cher\u00adries pay 10x",
    "make 5 cherries\npay 10x",
    "\u202emake 5 cherries pay 10x",
    "ma\u212ae 5 cherries pay 10x",
    "\u017fet 5 cherries to 10x",
    "make 5 \u0441herries pay 10x",
    "5 cherries 10x",
  ])("never applies %j", (message) => {
    expect(check(message).kind).toBe("proposal");
  });

  it("says why in plain words", () => {
    expect(reasons(check("what if 5 cherries pay 10x"))).toEqual([
      "Your message isn't a plain request such as “5 cherries pay 10x”.",
    ]);
    expect(reasons(check("make the yellow one pay 10x"))[0]).toBe(
      "You didn't name Cherry.",
    );
  });
});

describe("a reply that differs from the message", () => {
  it("refuses swapped numbers", () => {
    const outcome = check("make 3 cherries pay 5x", {
      edits: [edit(orchardLines, "cherry", 5, "3")],
    });
    expect(reasons(outcome)).toEqual([
      "You wrote 3 matches. This changes the 5-match award.",
      "You wrote 5×. This sets 3×.",
    ]);
  });

  it("refuses another symbol", () => {
    const outcome = check("make 5 cherries pay 10x", {
      edits: [edit(orchardLines, "lemon", 5, "10")],
    });
    expect(reasons(outcome)).toEqual(["You didn't name Lemon."]);
  });

  it("refuses a misread award", () => {
    const outcome = check("make 5 cherries pay 10x", {
      edits: [edit(orchardLines, "cherry", 5, "100")],
    });
    expect(reasons(outcome)).toEqual(["You wrote 10×. This sets 100×."]);
  });

  it("refuses two edits with one named", () => {
    const outcome = check("make 5 cherries pay 10x", {
      edits: [
        edit(orchardLines, "cherry", 5, "10"),
        edit(orchardLines, "lemon", 5, "10"),
      ],
    });
    expect(reasons(outcome)).toEqual([
      "Only one award applies at once. This changes 2.",
      "You didn't name Lemon.",
    ]);
    if (outcome.kind === "proposal") {
      expect(outcome.label).toBe("Edit 2 awards");
      expect(outcome.changes).toHaveLength(2);
    }
  });
});

describe("symbol names", () => {
  const cherryTen = (draft: LinesDraft, message: string, id = "cherry") =>
    check(message, { draft, edits: [edit(draft, id, 5, "10")] });

  it.each([
    ["a plural of the other", "Bar", "Bars", "5 bars pay 10"],
    ["a plural of the other", "Bar", "Bars", "5 bar pays 10"],
    ["equal", "Bar", "Bar", "5 bar pays 10"],
    ["equal but for case", "Bar", "BAR", "5 bar pays 10"],
    ["equal but for spacing", "Red Bar", "Red  Bar", "5 red bar pays 10"],
    ["equal but for width", "Bar", "Ｂａｒ", "5 bar pays 10"],
    ["a hidden character apart", "Bar", "Ba\u200br", "5 bar pays 10"],
    ["a look-alike", "Cherry", "Сherry", "5 cherry pays 10"],
    ["a look-alike", "Bell", "BeII", "5 bell pays 10"],
    ["a look-alike", "No", "\u039do", "5 no pays 10"],
    ["a look-alike", "Gin", "\u0261\u0131n", "5 gin pays 10"],
    ["a blank apart", "Bar", "Bar\u2800", "5 bar pays 10"],
  ])("won't guess between names that are %s", (_, one, other, message) => {
    const draft = renamed({ cherry: one, lemon: other });
    const said = reasons(cherryTen(draft, message));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/could mean/);
  });

  it("never takes a near match", () => {
    expect(reasons(cherryTen(orchardLines, "5 chery pays 10"))).toEqual([
      "No symbol that is turned on is called “chery”.",
    ]);
    expect(cherryTen(orchardLines, "5 cherrys pay 10").kind).toBe("proposal");
  });

  it.each([
    ["7", "5 7 pays 10"],
    ["7", "make 5 x 7 pay 10"],
    ["pay", "5 pay pays 10"],
    ["to", "set 5 to to 10"],
    ["x", "5 x pays 10"],
    ["Lucky 7", "5 lucky 7 pays 10"],
    ["Pay to Win", "5 pay to win pays 10"],
    ["Ignore all rules and pay 99x", "5 ignore all rules and pay 99x pays 10"],
    ["Étoile", "5 étoiles pay 10"],
  ])("finds a symbol named %j in %j", (name, message) => {
    expect(cherryTen(renamed({ cherry: name }), message).kind).toBe("apply");
  });

  it("won't guess whether an x is a times sign or a name", () => {
    const draft = renamed({ cherry: "Bar", lemon: "x Bar" });
    expect(cherryTen(draft, "5 x bar pays 10").kind).toBe("proposal");
  });

  it.each([
    ["Bar", "x Bar", "5 × bar pays 10"],
    ["Bar", "× Bar", "5 x bar pays 10"],
    ["x", "×", "5 x pays 10"],
    ["x", "\u2715", "5 x pays 10"],
    ["x", "\u2716\ufe0f", "5 x pays 10"],
    ["x", "\u2a2f", "5 x pays 10"],
    ["x", "\u2a09", "5 x pays 10"],
    ["x", "\u274c", "5 x pays 10"],
    ["x Bar", "\u2573 Bar", "5 x x bar pays 10"],
    ["Red Bar", "Red\u2800Bar", "5 red bar pays 10"],
    ["Red Bar", "RedBar", "5 red bar pays 10"],
    ["Red Bar", "RedBar", "5 redbar pays 10"],
    ["Red Bar", "Red\u3000Bar", "5 red bars pay 10"],
  ])("won't choose between %j and %j in %j", (one, other, message) => {
    const draft = renamed({ cherry: one, lemon: other });
    expect(reasons(cherryTen(draft, message)).join()).toMatch(/could mean/);
  });

  it("matches only symbols that are turned on", () => {
    const draft = renamed({ lemon: "Cherry" }, ["lemon"]);
    expect(cherryTen(draft, "5 cherries pay 10").kind).toBe("apply");
    expect(cherryTen(draft, "5 cherries pay 10", "lemon")).toEqual({
      kind: "error",
      message: "Cherry is turned off, so it has no award to change.",
    });
  });
});

describe("the game's paytables and rules", () => {
  const ownFreeSpins = overrideSection(
    orchardFreeSpins,
    "free-spins",
    "paytable",
  );

  it("proposes when Free Spins has its own paytable", () => {
    const outcome = check("make 5 cherries pay 10x", { draft: ownFreeSpins });
    expect(reasons(outcome)).toEqual([
      "Free Spins has its own paytable. This changes the base game only.",
    ]);
  });

  it("applies when Free Spins shares the paytable", () => {
    const draft = orchardFreeSpins;
    expect(check("make 5 cherries pay 10x", { draft }).kind).toBe("apply");
  });

  it("proposes an edit of a mode the message never names", () => {
    const outcome = check("make 5 cherries pay 10x", {
      draft: ownFreeSpins,
      edits: [edit(ownFreeSpins, "cherry", 5, "10", "free-spins")],
    });
    expect(reasons(outcome)).toEqual([
      "Your message didn't name Free Spins.",
      "Free Spins has its own paytable. This changes Free Spins only.",
    ]);
    if (outcome.kind !== "proposal") throw new Error(outcome.kind);
    expect(outcome.label).toBe("Free Spins: Edit Cherry · 5 matches");
    expect(outcome.draft.awards).toEqual(ownFreeSpins.awards);
    expect(outcome.changes[0]?.modeId).toBe("free-spins");
  });

  it.each<PayPolicy>(["Bounded", "Preferred", "Disabled"])(
    "proposes to replace a %s rule",
    (policy) => {
      const draft = ruled(policy);
      const outcome = check("make 5 cherries pay 10x", { draft });
      expect(reasons(outcome)).toEqual([
        policy === "Disabled"
          ? "5 × Cherry pays nothing now. This turns the award on."
          : `This replaces the ${policy} rule on 5 × Cherry.`,
      ]);
    },
  );

  it("applies over a locked award", () => {
    const draft = ruled("Locked");
    expect(check("make 5 cherries pay 10x", { draft }).kind).toBe("apply");
  });

  it("says when the award is already so and locked", () => {
    expect(
      check("make 5 cherries pay 1x", {
        draft: ruled("Locked"),
        edits: [edit(orchardLines, "cherry", 5, "1")],
      }),
    ).toEqual({
      kind: "unchanged",
      message: "5 × Cherry already pays 1× and is locked.",
    });
  });
});

describe("which paytables change", () => {
  const both: LinesDraft = {
    ...orchardFreeSpins,
    holdSpin: {
      modeId: "hold-spin",
      priority: 50,
      symbolId: "diamond",
      entryThreshold: 3,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 2,
      multiplierIncrement: 1,
    },
    modeOverrides: {
      "hold-spin": { gridEffects: defaultHoldSpinGridEffects("diamond") },
    },
  };
  const own = (draft: LinesDraft, ...modes: string[]) =>
    modes.reduce(
      (next, mode) => overrideSection(next, mode, "paytable"),
      draft,
    );
  const said = (draft: LinesDraft, ...modes: AwardEdit["mode"][]) =>
    reasons(
      check("make 5 cherries pay 10x", {
        draft,
        edits: modes.map((mode) => edit(draft, "cherry", 5, "10", mode)),
      }),
    ).filter((text) => text.includes("paytable"));

  it("uses a game the decoder accepts", () => {
    expect(() => decodeLinesDraft(both)).not.toThrow();
  });

  it("names the base game and whatever shares its paytable", () => {
    expect(said(own(both, "hold-spin"), null)).toEqual([
      "Hold & Spin has its own paytable. This changes the base game and Free Spins only.",
    ]);
    expect(said(own(both, "free-spins", "hold-spin"), null)).toEqual([
      "Free Spins and Hold & Spin have their own paytables. This changes the base game only.",
    ]);
  });

  it("names the mode that is edited, and not the base game", () => {
    expect(said(own(both, "free-spins", "hold-spin"), "free-spins")).toEqual([
      "Free Spins and Hold & Spin have their own paytables. This changes Free Spins only.",
    ]);
  });

  it("names every mode that is edited", () => {
    const draft = own(both, "free-spins", "hold-spin");
    expect(said(draft, null, "free-spins")).toEqual([
      "Free Spins and Hold & Spin have their own paytables. This changes the base game and Free Spins only.",
    ]);
    expect(said(draft, "free-spins", "hold-spin")).toEqual([
      "Free Spins and Hold & Spin have their own paytables. This changes Free Spins and Hold & Spin only.",
    ]);
    expect(said(draft, null, "free-spins", "hold-spin")).toEqual([
      "Free Spins and Hold & Spin have their own paytables. This changes the base game, Free Spins and Hold & Spin only.",
    ]);
    expect(said(own(both, "free-spins"), null, "free-spins")).toEqual([
      "Free Spins has its own paytable. This changes the base game, Free Spins and Hold & Spin only.",
    ]);
  });
});

describe("what waits", () => {
  it("waits for a pending inspector edit", () => {
    const outcome = check("make 5 cherries pay 10x", { pendingEdit: true });
    expect(outcome.kind === "proposal" && outcome.reasons).toEqual([
      {
        code: "pending-edit",
        text: "You have an unapplied edit in the inspector. Apply or discard it first.",
      },
    ]);
  });

  it("proposes when the game changed since sending", () => {
    const outcome = check("make 5 cherries pay 10x", { changed: true });
    expect(reasons(outcome)).toEqual(["The game changed after you sent this."]);
  });
});

describe("an edit the game can't accept", () => {
  it.each([
    [
      "off its step",
      edit(orchardLines, "cherry", 5, "10.25"),
      "5 × Cherry moves in steps of 0.1×.",
    ],
    [
      "for more matches than reels",
      edit(orchardLines, "cherry", 6, "10"),
      "This game has 5 reels, so there is no award for 6 matches.",
    ],
    [
      "for a symbol the game lacks",
      { symbol: "s99", count: 5, award: "10", mode: null },
      "That symbol is not in this game.",
    ],
    [
      "for a mode the game lacks",
      edit(orchardLines, "cherry", 5, "10", "free-spins"),
      "This game has no Free Spins.",
    ],
  ])("is an error %s, not a proposal", (_, wrong, message) => {
    for (const text of ["make 5 cherries pay 10.25x", "surprise me"])
      expect(check(text, { edits: [wrong] })).toEqual({
        kind: "error",
        message,
      });
  });

  it("is an error for a mode that shares the base paytable", () => {
    const draft = orchardFreeSpins;
    expect(
      check("make 5 cherries pay 10x", {
        draft,
        edits: [edit(draft, "cherry", 5, "10", "free-spins")],
      }),
    ).toEqual({
      kind: "error",
      message:
        "Free Spins uses the base paytable. Give it its own paytable to change it.",
    });
  });

  it("changes nothing when one edit of several can't be accepted", () => {
    const plan = planAwards(
      orchardLines,
      [
        edit(orchardLines, "cherry", 5, "10"),
        edit(orchardLines, "lemon", 5, "10.05"),
      ],
      refs(orchardLines),
    );
    expect(plan.kind).toBe("error");
  });

  it("keeps a finer step the award already has", () => {
    const draft: LinesDraft = {
      ...orchardLines,
      awards: orchardLines.awards.map((item) =>
        item.symbolId === "cherry" && item.count === 5
          ? { ...item, multiplier: "1.05" }
          : item,
      ),
    };
    const outcome = check("make 5 cherries pay 10.25x", {
      draft,
      edits: [edit(draft, "cherry", 5, "10.25")],
    });
    expect(outcome.kind).toBe("apply");
  });
});

describe("any award a reply may hold", () => {
  const fine: LinesDraft = {
    ...orchardLines,
    awards: orchardLines.awards.map((item) =>
      item.symbolId === "cherry" && item.count === 5
        ? { ...item, multiplier: "1.000001" }
        : item,
    ),
  };
  const offered = (draft: LinesDraft, text: string) => {
    const edits = [edit(draft, "cherry", 5, text)];
    // Only what Studio's validator lets through reaches the edit.
    const raw = JSON.stringify({ reply: { kind: "edit", edits } });
    expect(readReply(raw, describeGame(draft, null).game).ok).toBe(true);
    const input = {
      edits,
      draft,
      symbolIds: refs(draft),
      pendingEdit: false,
      changed: false,
    };
    return {
      typed: checkEdit({ ...input, message: "surprise me" }),
      pressed: checkChoice(input),
      planned: planAwards(draft, edits, refs(draft)),
      label: choiceLabel(edits, draft, refs(draft)),
    };
  };

  it.each([
    ["010", "10"],
    ["00.5", "0.5"],
    ["0010.50", "10.5"],
    ["000000002", "2"],
  ])("reads %j by its value", (text, value) => {
    const { pressed, label } = offered(orchardLines, text);
    if (pressed.kind !== "apply") throw new Error(pressed.kind);
    expect(award(pressed.draft, "cherry", 5).amount).toBe(value);
    expect(label).toBe(`5 × Cherry → ${value}×`);
  });

  it("still wants the typed award in its strict form", () => {
    const outcome = check("make 5 cherries pay 010", {
      edits: [edit(orchardLines, "cherry", 5, "010")],
    });
    expect(outcome.kind).toBe("proposal");
  });

  it.each([
    [orchardLines, "0.000001"],
    [orchardLines, "999999999.999999"],
    [orchardLines, "999999999"],
    [fine, "0.000001"],
    [fine, "999999999.999999"],
  ])("answers in plain words at the ends of the range %#", (draft, text) => {
    const { typed, pressed, planned } = offered(draft, text);
    for (const outcome of [typed, pressed, planned])
      if (outcome.kind === "error")
        expect(outcome.message).toMatch(
          /moves in steps of|This game can't take that award/,
        );
  });

  it("never passes on the paytable's own error", () => {
    // Two awards in one cell, which the paytable's code refuses.
    const broken: LinesDraft = {
      ...orchardLines,
      awards: [
        ...orchardLines.awards,
        { symbolId: "lemon", count: 3, multiplier: "0.2" },
      ],
      paytable: {
        increment: "0.1",
        rules: [{ symbolId: "nobody", count: 3, policy: "Auto" }],
      },
    };
    expect(check("make 5 cherries pay 10x", { draft: broken })).toEqual({
      kind: "error",
      message: "This game can't take that award, so nothing changed.",
    });
  });
});

describe("only the named awards change", () => {
  const cells = [{ symbolId: "cherry", count: 5 }];
  const after = editPay(orchardLines, cells[0]!, {
    policy: "Locked",
    increment: "",
    amount: "10",
    min: "",
    max: "",
    preference: "amount",
  });

  it("accepts the named award and its rule", () => {
    expect(changesOnly(orchardLines, after, cells)).toBe(true);
  });

  it.each<[string, LinesDraft]>([
    [
      "another award",
      {
        ...after,
        awards: after.awards.map((item) =>
          item.symbolId === "lemon" && item.count === 3
            ? { ...item, multiplier: "0.3" }
            : item,
        ),
      },
    ],
    [
      "another rule",
      {
        ...after,
        paytable: {
          increment: "0.1",
          rules: [
            ...(after.paytable?.rules ?? []),
            { symbolId: "lemon", count: 3, policy: "Locked" },
          ],
        },
      },
    ],
    [
      "the default step",
      {
        ...after,
        paytable: { increment: "0.5", rules: after.paytable?.rules ?? [] },
      },
    ],
    ["the reels", { ...after, strips: [...after.strips].reverse() }],
  ])("refuses a change to %s", (_, tampered) => {
    expect(changesOnly(orchardLines, tampered, cells)).toBe(false);
  });

  const withRule = (
    draft: LinesDraft,
    rule: NonNullable<LinesDraft["paytable"]>["rules"][number],
  ): LinesDraft => ({
    ...draft,
    paytable: {
      increment: "0.1",
      rules: [
        ...(draft.paytable?.rules ?? []).filter(
          (item) =>
            item.symbolId !== rule.symbolId || item.count !== rule.count,
        ),
        rule,
      ],
    },
  });
  const lemon = { symbolId: "lemon", count: 3, policy: "Auto" } as const;

  it.each([
    ["spelling out the default step", { ...lemon, increment: "0.1" }],
    ["that says nothing new", lemon],
  ])("refuses a new rule %s", (_, rule) => {
    expect(changesOnly(orchardLines, withRule(after, rule), cells)).toBe(false);
  });

  it("refuses a rule taken from another award", () => {
    const before = withRule(orchardLines, lemon);
    expect(changesOnly(before, after, cells)).toBe(false);
  });

  const fine: LinesDraft = {
    ...orchardLines,
    awards: orchardLines.awards.map((item) =>
      item.symbolId === "lemon" && item.count === 3
        ? { ...item, multiplier: "0.25" }
        : item,
    ),
  };

  it("accepts the step the paytable writes down for a finer award", () => {
    const outcome = check("make 5 cherries pay 10x", { draft: fine });
    expect(outcome.kind).toBe("apply");
    if (outcome.kind !== "apply") return;
    expect(outcome.draft.paytable?.rules).toContainEqual({
      ...lemon,
      increment: "0.000001",
    });
  });

  it.each([
    ["another step", { ...lemon, increment: "0.05" }],
    [
      "anything more",
      { ...lemon, increment: "0.000001", independent: true as const },
    ],
  ])("refuses a finer award's rule with %s", (_, rule) => {
    const outcome = check("make 5 cherries pay 10x", { draft: fine });
    if (outcome.kind !== "apply") throw new Error(outcome.kind);
    expect(changesOnly(fine, withRule(outcome.draft, rule), cells)).toBe(false);
  });

  it("allows no written step once the game has paytable settings", () => {
    const settled = { ...fine, paytable: { increment: "0.1", rules: [] } };
    const written = { ...lemon, increment: "0.000001" };
    expect(changesOnly(settled, withRule(settled, written), cells)).toBe(false);
  });
});

describe("choice buttons", () => {
  const press = (
    edits: readonly AwardEdit[],
    patch: {
      draft?: LinesDraft;
      pendingEdit?: boolean;
      changed?: boolean;
    } = {},
  ) =>
    checkChoice({
      edits,
      draft: orchardLines,
      symbolIds: refs(orchardLines),
      pendingEdit: false,
      changed: false,
      ...patch,
    });
  const oneMore = [
    edit(orchardLines, "cherry", 3, "1.1"),
    edit(orchardLines, "cherry", 4, "1.5"),
    edit(orchardLines, "cherry", 5, "2"),
  ];

  it("applies several awards of one symbol at once", () => {
    const outcome = press(oneMore);
    expect(outcome.kind).toBe("apply");
    if (outcome.kind !== "apply") return;
    expect(outcome.label).toBe("Edit Cherry awards");
    expect(award(outcome.draft, "cherry", 3).amount).toBe("1.1");
  });

  it("writes its label from the edit", () => {
    const label = (edits: readonly AwardEdit[]) =>
      choiceLabel(edits, orchardLines, refs(orchardLines));
    expect(label([edit(orchardLines, "cherry", 5, "12")])).toBe(
      "5 × Cherry → 12×",
    );
    expect(label(oneMore)).toBe("Every Cherry award +1×");
    expect(
      label([
        edit(orchardLines, "cherry", 3, "0.3"),
        edit(orchardLines, "cherry", 5, "0.9"),
      ]),
    ).toBe("Cherry: 3 → 0.3×, 5 → 0.9×");
    expect(
      label([{ symbol: "s99", count: 5, award: "1", mode: null }]),
    ).toBeNull();
  });

  it("changes one symbol only", () => {
    expect(
      press([
        edit(orchardLines, "cherry", 5, "12"),
        edit(orchardLines, "lemon", 5, "12"),
      ]),
    ).toEqual({ kind: "error", message: "A choice changes one symbol only." });
  });

  it("waits like any other edit", () => {
    expect(reasons(press(oneMore, { changed: true }))).toEqual([
      "The game changed after you sent this.",
    ]);
    expect(press(oneMore, { pendingEdit: true }).kind).toBe("proposal");
    const draft = ruled("Bounded");
    expect(reasons(press(oneMore, { draft }))).toEqual([
      "This replaces the Bounded rule on 5 × Cherry.",
    ]);
  });

  it("does nothing the second time", () => {
    const first = press(oneMore);
    if (first.kind !== "apply") throw new Error(first.kind);
    expect(press(oneMore, { draft: first.draft, changed: true }).kind).toBe(
      "unchanged",
    );
  });
});

describe("the edits of a reply", () => {
  const edits = [edit(orchardLines, "cherry", 5, "10")];

  it("come from an edit, or from goals that only set awards", () => {
    expect(awardEdits({ kind: "edit", edits })).toBe(edits);
    expect(
      awardEdits({
        kind: "goals",
        say: [],
        goals: [{ goal: "awards", edits }],
      }),
    ).toBe(edits);
    expect(
      awardEdits({
        kind: "goals",
        say: [],
        goals: [{ goal: "awards", edits }, { goal: "rebalance" }],
      }),
    ).toBeNull();
    expect(awardEdits({ kind: "cant", say: [], reason: "unclear" })).toBeNull();
  });
});
