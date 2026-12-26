import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { buildAllocationLedger } from "../model/lines-allocation";
import {
  activeLines,
  decodeLinesDraft,
  draftDimensions,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { mixHitRate } from "../model/live-mix";
import { percent } from "../model/live-mix-display";
import { overrideSection, resolveModeDraft } from "../model/mode-overrides";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { editPay, readPayCell } from "../model/paytable-model";
import { countStops } from "../model/reel-constraints";
import { cellWeightRows } from "../model/reel-source";
import { solarWays } from "../model/starters/solar-ways";
import { GameSynthesisPanel } from "../targets/game-synthesis-panel";
import { synthesizeMatchingGame } from "../targets/game-synthesizer";
import { LiveMix } from "../targets/live-mix-view";
import type { Goal } from "./contract";
import { describeGame } from "./describe-game";
import { draftFingerprint } from "./draft-fingerprint";
import { isOutOfDate, proposeGoals, recalculate } from "./proposal";
import type { Proposal, ProposalOutcome } from "./proposal";

const orchard = decodeLinesDraft(orchardLines);
const freeSpins = decodeLinesDraft(orchardFreeSpins);

/** What the feasibility service would say. Tests replace it as they need. */
let blockers: unknown[] = [];
let failing = false;

const bodyOf = (init?: RequestInit) =>
  typeof init?.body === "string" ? init.body : "";

beforeEach(() => {
  blockers = [];
  failing = false;
  vi.stubGlobal(
    "fetch",
    vi.fn((_path: string, init?: RequestInit) => {
      if (failing) return Promise.resolve(new Response(null, { status: 500 }));
      if (bodyOf(init).includes('"checkExactPayouts":true'))
        return Promise.resolve(Response.json({ exactPayoutEvidence: [] }));
      return Promise.resolve(
        Response.json({
          support: { method: "enumerated" },
          assessment: {
            blockers,
            coverageGaps: [],
            export: "blocked",
          },
          planHash: null,
        }),
      );
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

/** The references a request for this draft would give its symbols. */
const refs = (draft: LinesDraft) => describeGame(draft, null).symbolIds;

function ref(draft: LinesDraft, id: string) {
  for (const [key, value] of refs(draft)) if (value === id) return key;
  throw new Error(`No symbol ${id}.`);
}

const propose = (goals: readonly Goal[], draft: LinesDraft = orchard) =>
  proposeGoals(draft, goals, refs(draft));

async function proposal(
  goals: readonly Goal[],
  draft: LinesDraft = orchard,
): Promise<Proposal> {
  const outcome = await propose(goals, draft);
  if (outcome.kind !== "proposal") throw new Error(outcome.message);
  return outcome;
}

function refusal(outcome: ProposalOutcome) {
  if (outcome.kind === "proposal") throw new Error("Expected no candidate.");
  return outcome.message;
}

function mixOf(draft: LinesDraft) {
  const ledger = buildAllocationLedger(draft.targets);
  return {
    rtp: percent(ledger.contribution),
    hitRate: percent(mixHitRate(ledger)),
  };
}

const rtp = (value: string): Goal => ({ goal: "rtp", rtp: value });
const volatility = (
  value: "low" | "medium" | "high" | "extreme" | "more" | "less",
): Goal => ({ goal: "volatility", volatility: value });
const rebalance: Goal = { goal: "rebalance" };

function renderMix(initial: LinesDraft) {
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  render(
    <div className="studio-preview">
      <LiveMix
        draft={draft}
        stage="targets"
        available={["game", "targets"]}
        inspect={(selected) => draft.select(selected)}
        openStage={() => undefined}
        openPlaytest={() => undefined}
        shellSections={false}
      />
    </div>,
  );
  return draft;
}

describe("the same candidate as the existing panels", () => {
  it("picks a volatility profile as its button does", async () => {
    const draft = renderMix(orchard);
    await userEvent.click(
      within(
        screen.getByRole("group", { name: "Volatility profiles" }),
      ).getByRole("button", { name: /^High/u }),
    );
    const found = await proposal([volatility("high")]);
    expect(found.candidate).toEqual(draft.revision.get().value);
    expect(mixOf(found.candidate)).toEqual({ rtp: "96%", hitRate: "25%" });
  });

  it("sets a Target RTP as its preset does", async () => {
    const draft = renderMix(orchard);
    await userEvent.click(
      within(
        screen.getByRole("group", { name: "Target RTP presets" }),
      ).getByRole("button", { name: "94%" }),
    );
    const found = await proposal([rtp("94")]);
    expect(found.candidate).toEqual(draft.revision.get().value);
    expect(mixOf(found.candidate)).toEqual({ rtp: "94%", hitRate: "35%" });
  });

  it("rebalances as Synthesize matching game does", async () => {
    const draft = createStudioDraft(orchard, decodeLinesDraft, "base");
    render(
      <GameSynthesisPanel
        draft={draft}
        pending={false}
        available={["targets"]}
        openStage={() => undefined}
        startWithProposal
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Apply/u }));
    await waitFor(() => expect(draft.history.get().position).toBe(1));
    const found = await proposal([rebalance]);
    expect(found.candidate).toEqual(draft.revision.get().value);
    expect(found.label).toBe("Chat: rebalance");
  });
});

describe("targets", () => {
  it("changes only the targets, with both kinds of figures", async () => {
    const found = await proposal([rtp("94"), volatility("high")]);
    expect(found.candidate.awards).toEqual(orchard.awards);
    expect(found.candidate.strips).toEqual(orchard.strips);
    expect(found.gameChanged).toBe(false);
    expect(found.targetsChanged).toBe(true);
    expect(found.before.targets).toMatchObject({
      rtp: "96%",
      hitRate: "35%",
      volatility: "medium",
    });
    expect(found.after.targets).toMatchObject({
      rtp: "94%",
      hitRate: "25%",
      volatility: "high",
    });
    // The natural figures are what the game pays, which no target changes.
    expect(found.after.natural).toEqual(found.before.natural);
    expect(found.feasibility?.method).toBe("enumerated");
    expect(found.label).toBe("Chat: high volatility, 94% RTP");
  });

  it("rebalances too when asked for a target the game already has", async () => {
    const found = await proposal([rtp("96"), volatility("more")]);
    expect(found.goals).toEqual([rtp("96"), volatility("more"), rebalance]);
    expect(found.after.targets?.volatility).toBe("high");
    expect(found.gameChanged).toBe(true);
    expect(found.candidate).toEqual(
      synthesizeMatchingGame({
        ...orchard,
        targets: found.candidate.targets,
      }).candidate,
    );
    expect(found.after.natural?.rtp).not.toBe(found.before.natural?.rtp);
    expect(Math.abs((found.after.natural?.rtp ?? 0) - 0.96)).toBeLessThan(
      Math.abs((found.before.natural?.rtp ?? 0) - 0.96),
    );
  });

  it("takes the next profile with a lower hit rate, from custom targets too", async () => {
    // 30% hits is no profile's: more volatile is High (25%), less is Medium (35%).
    const custom: LinesDraft = {
      ...orchard,
      targets: {
        ...orchard.targets,
        zero: { ...orchard.targets.zero, share: locked(70n) },
        ranges: orchard.targets.ranges.map((range, index) =>
          index === 0 ? { ...range, share: locked(10n) } : range,
        ),
      },
    };
    expect(mixOf(custom).hitRate).toBe("30%");
    const more = await proposal([volatility("more")], custom);
    expect(mixOf(more.candidate).hitRate).toBe("25%");
    const less = await proposal([volatility("less")], custom);
    expect(mixOf(less.candidate).hitRate).toBe("35%");
  });

  it("says when the highest volatility is already set", async () => {
    const extreme = (await proposal([volatility("extreme")])).candidate;
    expect(refusal(await propose([volatility("more")], extreme))).toBe(
      "The targets are already at the highest volatility.",
    );
    const low = (await proposal([volatility("low")])).candidate;
    expect(refusal(await propose([volatility("less")], low))).toBe(
      "The targets are already at the lowest volatility.",
    );
  });

  it.each(["91", "98.5"])("refuses %s%% RTP", async (value) => {
    expect(refusal(await propose([rtp(value)]))).toBe(
      "Target RTP must be between 92% and 98%.",
    );
  });

  it("gives no candidate for targets the game can't reach", async () => {
    blockers = [
      { code: "invalid-cap" },
      { code: "impossible-payout", payout: "1000000" },
    ];
    expect(refusal(await propose([rtp("94")]))).toBe(
      "These targets can't be reached. Set a positive maximum win.",
    );
  });

  it("gives no candidate when feasibility can't be checked", async () => {
    failing = true;
    expect(refusal(await propose([rtp("94")]))).toBe(
      "Studio could not check feasibility. Try again.",
    );
  });

  it("leaves a game Studio can't measure instantly without natural figures", async () => {
    const ways = decodeLinesDraft(solarWays);
    const found = await proposal([rtp("94")], ways);
    expect(found.before.natural).toBeNull();
    expect(found.after.natural).toBeNull();
    expect(found.after.targets?.rtp).toBe("94%");
    expect(refusal(await propose([rebalance], ways))).toMatch(
      /can't rebalance this game instantly.*Optimize/u,
    );
  });
});

function locked(percentage: bigint) {
  return {
    kind: "locked" as const,
    value: { numerator: percentage, denominator: 100n },
  };
}

describe("awards", () => {
  const cherry = (award: string, mode: "free-spins" | null = null): Goal => ({
    goal: "awards",
    edits: [{ symbol: ref(orchard, "cherry"), count: 5, award, mode }],
  });

  it("keeps a locked award through a rebalance", async () => {
    const found = await proposal([cherry("7"), rebalance]);
    const cell = readPayCell(found.candidate, {
      symbolId: "cherry",
      count: 5,
    });
    expect(cell).toMatchObject({ amount: "7", policy: "Locked" });
    expect(found.awards).toContainEqual({
      symbolId: "cherry",
      symbol: "Cherry",
      count: 5,
      modeId: "base",
      before: "1",
      after: "7",
    });
  });

  it("changes a mode's own paytable only", async () => {
    const own = decodeLinesDraft(
      overrideSection(freeSpins, "free-spins", "paytable"),
    );
    const found = await proposal([cherry("7", "free-spins")], own);
    expect(found.candidate.awards).toEqual(own.awards);
    expect(found.awards).toEqual([
      expect.objectContaining({ modeId: "free-spins", after: "7" }),
    ]);
  });

  it("refuses an edit of a paytable the mode only inherits", async () => {
    expect(
      refusal(await propose([cherry("7", "free-spins")], freeSpins)),
    ).toMatch(/uses the base paytable/u);
  });

  it("gives Free Spins it adds their own paytable for a Free Spins award", async () => {
    const found = await proposal([
      {
        goal: "free-spins",
        enabled: true,
        trigger: 3,
        spins: 12,
        retrigger: null,
        retriggerSpins: null,
        multiplier: null,
      },
      cherry("7", "free-spins"),
    ]);
    const mode = resolveModeDraft(found.candidate, "free-spins").draft;
    expect(readPayCell(mode, { symbolId: "cherry", count: 5 }).amount).toBe(
      "7",
    );
    expect(found.candidate.awards).toEqual(orchard.awards);
  });

  it("says when the game already has what was asked", async () => {
    const set = (await proposal([cherry("7")])).candidate;
    expect(await propose([cherry("7")], set)).toMatchObject({
      kind: "unchanged",
    });
  });

  it("gives no candidate when one goal fails", async () => {
    expect(refusal(await propose([rtp("94"), cherry("7.25")]))).toMatch(
      /moves in steps of 0\.1×/u,
    );
  });
});

describe("symbols", () => {
  const onReels = (draft: LinesDraft, id: string) =>
    draft.strips.map((strip) => countStops(strip, id));

  it("adds a symbol that is on every reel and pays like its tier", async () => {
    const found = await proposal([
      { goal: "symbol-add", name: "Crown", tier: "Premium" },
    ]);
    const crown = found.candidate.symbols.at(-1);
    expect(crown).toMatchObject({
      id: "crown",
      name: "Crown",
      tier: "Premium",
      enabled: true,
    });
    expect(onReels(found.candidate, "crown")).toEqual([1, 1, 1, 1, 1]);
    expect(
      found.candidate.awards
        .filter(({ symbolId }) => symbolId === "crown")
        .map(({ count, multiplier }) => [count, multiplier]),
    ).toEqual([
      [3, "2"],
      [4, "10"],
      [5, "100"],
    ]);
    expect(found.notes).toEqual([
      "Adds Crown, a Premium symbol with one stop on each reel. It pays what Seven pays.",
    ]);
  });

  it("refuses a second symbol of one name", async () => {
    expect(
      refusal(
        await propose([{ goal: "symbol-add", name: "cherry", tier: "Low" }]),
      ),
    ).toBe("There is already a symbol called Cherry.");
  });

  it("removes a symbol and moves its stops to one of its tier", async () => {
    const found = await proposal([
      { goal: "symbol-remove", symbol: ref(orchard, "cherry") },
    ]);
    expect(found.candidate.symbols.map(({ id }) => id)).not.toContain("cherry");
    expect(onReels(found.candidate, "lemon")).toEqual(
      onReels(orchard, "cherry").map(
        (count, reel) => count + (onReels(orchard, "lemon")[reel] ?? 0),
      ),
    );
    expect(found.notes).toEqual([
      "Removes Cherry. Its reel stops and awards move to Lemon.",
    ]);
  });

  it("turns a symbol off and on", async () => {
    const off = await proposal([
      {
        goal: "symbol-enabled",
        symbol: ref(orchard, "bell"),
        enabled: false,
      },
    ]);
    expect(off.candidate.symbols.find(({ id }) => id === "bell")?.enabled).toBe(
      false,
    );
    const on = await proposal(
      [
        {
          goal: "symbol-enabled",
          symbol: ref(off.candidate, "bell"),
          enabled: true,
        },
      ],
      off.candidate,
    );
    expect(on.candidate.symbols.find(({ id }) => id === "bell")?.enabled).toBe(
      true,
    );
  });

  it("renames a symbol", async () => {
    const found = await proposal([
      { goal: "symbol-rename", symbol: ref(orchard, "cherry"), name: "Plum" },
    ]);
    expect(found.candidate.symbols[0]?.name).toBe("Plum");
    expect(found.label).toBe("Chat: rename Cherry to Plum");
  });

  it.each([
    ["more", 1],
    ["less", -1],
  ] as const)("makes a symbol show %s often", async (change, sign) => {
    const found = await proposal([
      { goal: "symbol-frequency", symbol: ref(orchard, "cherry"), change },
    ]);
    const before = onReels(orchard, "cherry");
    onReels(found.candidate, "cherry").forEach((count, reel) =>
      expect(Math.sign(count - (before[reel] ?? 0))).toBe(sign),
    );
    expect(found.candidate.strips.map(({ length }) => length)).toEqual(
      orchard.strips.map(({ length }) => length),
    );
  });
});

describe("a game that draws each cell on its own", () => {
  const independent = decodeLinesDraft({ ...orchard, source: "independent" });

  it("changes a symbol's cell weight, not its stops", async () => {
    const found = await proposal(
      [
        {
          goal: "symbol-frequency",
          symbol: ref(independent, "cherry"),
          change: "more",
        },
      ],
      independent,
    );
    const weight = (draft: LinesDraft) =>
      new Map(cellWeightRows(draft)).get("cherry") ?? 0;
    expect(weight(found.candidate)).toBeGreaterThan(weight(independent));
    expect(found.candidate.strips).toEqual(independent.strips);
  });

  it("refuses a change to its reels", async () => {
    const outcome = await propose(
      [{ goal: "reel-length", reel: null, length: 12 }],
      independent,
    );
    expect(refusal(outcome)).toMatch(/reel strips change nothing/u);
  });
});

describe("reels, lines, grid and features", () => {
  it("changes a reel's length", async () => {
    const found = await proposal([
      { goal: "reel-length", reel: 2, length: 12 },
    ]);
    expect(found.candidate.strips.map(({ length }) => length)).toEqual([
      10, 12, 10, 10, 10,
    ]);
  });

  it("sets how many stops a symbol has on a reel", async () => {
    const found = await proposal([
      {
        goal: "reel-stops",
        reel: 1,
        symbol: ref(orchard, "seven"),
        stops: 2,
      },
    ]);
    expect(countStops(found.candidate.strips[0] ?? [], "seven")).toBe(2);
    expect(found.candidate.strips[0]).toHaveLength(10);
    expect(found.candidate.strips.slice(1)).toEqual(orchard.strips.slice(1));
    expect(found.candidate.reelConstraints).toEqual(orchard.reelConstraints);
  });

  it("refuses a reel the game doesn't have", async () => {
    expect(
      refusal(await propose([{ goal: "reel-length", reel: 6, length: 12 }])),
    ).toBe("This game has no reel 6.");
  });

  it("generates a set of paylines as the paylines panel does", async () => {
    const found = await proposal([{ goal: "lines", lines: 20 }]);
    expect(activeLines(found.candidate.lines)).toHaveLength(20);
  });

  it("resizes the grid", async () => {
    const found = await proposal([{ goal: "grid", reels: 5, rows: 4 }]);
    expect(draftDimensions(found.candidate)).toMatchObject({
      reels: 5,
      rows: 4,
    });
    expect(found.after.natural).toBeNull();
  });

  it("adds, changes and removes Free Spins", async () => {
    const settings = {
      goal: "free-spins",
      trigger: null,
      spins: null,
      retrigger: null,
      retriggerSpins: null,
      multiplier: null,
    } as const;
    const added = await proposal([{ ...settings, enabled: true }]);
    expect(added.candidate.freeSpins).toMatchObject({
      symbolId: "star",
      entryThreshold: 3,
      initialSpins: 2,
      retriggerSpins: 3,
    });
    const changed = await proposal(
      [{ ...settings, enabled: true, spins: 12, multiplier: 2 }],
      added.candidate,
    );
    expect(changed.candidate.freeSpins).toMatchObject({
      initialSpins: 12,
      initialMultiplier: 2,
      entryThreshold: 3,
    });
    const removed = await proposal(
      [{ ...settings, enabled: false }],
      added.candidate,
    );
    expect(removed.candidate.freeSpins).toBeUndefined();
    expect(removed.candidate.winRules).toBeUndefined();
  });

  it("adds and removes Hold & Spin", async () => {
    const settings = { goal: "hold-spin", trigger: 6, spins: null } as const;
    const added = await proposal([{ ...settings, enabled: true }]);
    expect(added.candidate.holdSpin).toMatchObject({
      symbolId: "bell",
      entryThreshold: 6,
      initialSpins: 3,
    });
    const removed = await proposal(
      [{ ...settings, enabled: false }],
      added.candidate,
    );
    expect(removed.candidate.holdSpin).toBeUndefined();
  });
});

describe("payout warnings", () => {
  it("carries what the panels would warn about", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_path: string, init?: RequestInit) =>
        Promise.resolve(
          Response.json(
            bodyOf(init).includes('"checkExactPayouts":true')
              ? {
                  exactPayoutEvidence: [{ method: "impossible", payout: "0" }],
                }
              : {
                  support: { method: "enumerated" },
                  assessment: {
                    blockers: [],
                    coverageGaps: [],
                    export: "blocked",
                  },
                  planHash: null,
                },
          ),
        ),
      ),
    );
    const found = await proposal([rtp("94")]);
    expect(found.payoutWarnings).toContain(
      "Base · No win (0×) is impossible with this game.",
    );
  });
});

describe("out of date", () => {
  it("follows the draft, not the order of its keys", () => {
    const { symbols, ...rest } = orchard;
    const reordered: LinesDraft = { ...rest, symbols };
    expect(Object.keys(reordered)).not.toEqual(Object.keys(orchard));
    expect(draftFingerprint(reordered)).toBe(draftFingerprint(orchard));
  });

  it("ignores what the person can't see change", () => {
    const same: LinesDraft = {
      ...orchard,
      awards: [...orchard.awards].reverse(),
      reelConstraints: [],
      lockedStops: [],
    };
    expect(draftFingerprint(same)).toBe(draftFingerprint(orchard));
  });

  it("marks a proposal once the game changes, and not after undo", async () => {
    const draft = createStudioDraft(orchard, decodeLinesDraft, "base");
    const found = await proposal([rtp("94")]);
    expect(isOutOfDate(found, draft.revision.get().value)).toBe(false);
    draft.edit("Edit pay", (value) =>
      editPay(
        value,
        { symbolId: "bell", count: 4 },
        {
          policy: "Locked",
          increment: "",
          amount: "12",
          min: "",
          max: "",
          preference: "amount",
        },
      ),
    );
    expect(isOutOfDate(found, draft.revision.get().value)).toBe(true);
    draft.undo();
    expect(isOutOfDate(found, draft.revision.get().value)).toBe(false);
  });

  it("recalculates the same goals on the game as it is now", async () => {
    const goals = [rtp("96"), volatility("more")];
    const found = await proposal(goals);
    const changed: LinesDraft = {
      ...orchard,
      symbols: orchard.symbols.map((symbol) =>
        symbol.id === "cherry" ? { ...symbol, name: "Plum" } : symbol,
      ),
    };
    const again = await recalculate(found, changed);
    if (again.kind !== "proposal") throw new Error(again.message);
    expect(again.goals).toEqual(found.goals);
    expect(again.candidate.symbols[0]?.name).toBe("Plum");
    expect(isOutOfDate(again, changed)).toBe(false);
  });
});

const lockedWeight = (draft: LinesDraft, id: string): LinesDraft => ({
  ...draft,
  symbols: draft.symbols.map((symbol) =>
    symbol.id === id
      ? { ...symbol, weight: { ...symbol.weight, policy: "Locked" } }
      : symbol,
  ),
});

const stopsOf = (draft: LinesDraft, reel: number, id: string) =>
  countStops(draft.strips[reel] ?? [], id);

const everySymbolStays = (before: LinesDraft, after: LinesDraft) =>
  before.strips.forEach((strip, reel) =>
    new Set(strip).forEach((id) =>
      expect(stopsOf(after, reel, id), `${id} ${reel}`).toBeGreaterThan(0),
    ),
  );

const cherries = (draft: LinesDraft, stops: number): Goal => ({
  goal: "reel-stops",
  reel: 1,
  symbol: ref(draft, "cherry"),
  stops,
});

describe("a count Studio can't deliver", () => {
  it("is refused when position locks leave no room", async () => {
    const draft = decodeLinesDraft({
      ...orchard,
      lockedStops: [1, 2, 3, 5, 6, 7, 8].map((stop) => ({ reel: 0, stop })),
    });
    const outcome = await propose([cherries(draft, 5)], draft);
    expect(refusal(outcome)).toMatch(/[Uu]nlock .*stops/u);
  });

  it("is refused when count locks leave too few stops", async () => {
    const draft = decodeLinesDraft({
      ...orchard,
      reelConstraints: [
        {
          reel: 0,
          counts: [
            { symbolId: "bell", count: 2 },
            { symbolId: "lemon", count: 2 },
            { symbolId: "seven", count: 1 },
          ],
        },
      ],
    });
    const outcome = await propose([cherries(draft, 5)], draft);
    expect(refusal(outcome)).toMatch(/[Uu]nlock .*Bell.*Lemon.*Seven.*count/u);
  });
});

describe("the other symbols on a reel", () => {
  it("all stay when one takes most of it", async () => {
    const draft = decodeLinesDraft(orchardFreeSpins);
    const found = await proposal([cherries(draft, 7)], draft);
    expect(stopsOf(found.candidate, 0, "cherry")).toBe(7);
    everySymbolStays(draft, found.candidate);
  });

  it("all stay when a reel gets shorter", async () => {
    const found = await proposal([{ goal: "reel-length", reel: 1, length: 6 }]);
    expect(found.candidate.strips[0]).toHaveLength(6);
    everySymbolStays(orchard, found.candidate);
    expect(
      refusal(await propose([{ goal: "reel-length", reel: 1, length: 5 }])),
    ).toMatch(/at least one/u);
  });
});

describe("a locked weight", () => {
  const draft = lockedWeight(orchard, "lemon");
  const sameLemons = (after: LinesDraft) =>
    draft.strips.forEach((_, reel) =>
      expect(stopsOf(after, reel, "lemon")).toBe(stopsOf(draft, reel, "lemon")),
    );

  it("keeps its stops when another symbol gets more", async () => {
    sameLemons(
      (
        await proposal(
          [
            {
              goal: "symbol-frequency",
              symbol: ref(draft, "cherry"),
              change: "more",
            },
          ],
          draft,
        )
      ).candidate,
    );
    sameLemons((await proposal([cherries(draft, 4)], draft)).candidate);
  });

  it("can't be given another count", async () => {
    const outcome = await propose(
      [
        {
          goal: "reel-stops",
          reel: 1,
          symbol: ref(draft, "lemon"),
          stops: 3,
        },
      ],
      draft,
    );
    expect(refusal(outcome)).toMatch(/Lemon is locked/u);
  });

  it.each([8, 13])("keeps its stops on a reel of %i", async (length) => {
    const found = await proposal(
      [{ goal: "reel-length", reel: null, length }],
      draft,
    );
    sameLemons(found.candidate);
    everySymbolStays(draft, found.candidate);
  });

  it("takes no stops from a symbol that leaves", async () => {
    for (const goal of [
      { goal: "symbol-remove", symbol: ref(draft, "cherry") },
      { goal: "symbol-enabled", symbol: ref(draft, "cherry"), enabled: false },
    ] as const)
      sameLemons((await proposal([goal], draft)).candidate);
  });

  it("stops its own symbol leaving", async () => {
    const outcome = await propose(
      [{ goal: "symbol-remove", symbol: ref(draft, "lemon") }],
      draft,
    );
    expect(refusal(outcome)).toMatch(/Lemon is locked/u);
  });

  it("refuses when every other symbol is locked", async () => {
    const all = orchard.symbols
      .filter(({ id }) => id !== "cherry")
      .reduce((game, { id }) => lockedWeight(game, id), orchard);
    const outcome = await propose(
      [{ goal: "symbol-remove", symbol: ref(all, "cherry") }],
      all,
    );
    expect(refusal(outcome)).toMatch(/[Uu]nlock/u);
  });
});

describe("recalculating", () => {
  it("allows what the first run allowed", async () => {
    const first = await proposal([
      { goal: "grid", reels: 5, rows: 4 },
      rtp("96"),
    ]);
    const again = await recalculate(first, orchard);
    expect(again).toMatchObject({
      kind: "proposal",
      goals: first.goals,
      label: first.label,
      warnings: first.warnings,
    });
  });
});

describe("an empty section of a mode", () => {
  const own = decodeLinesDraft(
    overrideSection(orchardFreeSpins, "free-spins", "paytable"),
  );
  const inherited: LinesDraft = decodeLinesDraft(orchardFreeSpins);
  const withSection = (draft: LinesDraft, section: object) =>
    ({
      ...draft,
      modeOverrides: {
        ...draft.modeOverrides,
        "free-spins": { ...draft.modeOverrides?.["free-spins"], ...section },
      },
    }) as LinesDraft;

  it.each([
    ["paytable", { paytable: { awards: [] } }],
    ["paylines", { lines: [] }],
    ["grid effects", { gridEffects: [] }],
  ])("is not the base's %s", (_, section) => {
    const empty = withSection(inherited, section);
    expect(draftFingerprint(empty)).not.toBe(draftFingerprint(inherited));
  });

  it("stays the same once saved and reopened", () => {
    const empty = withSection(own, { paytable: { awards: [] } });
    expect(draftFingerprint(decodeLinesDraft(empty))).toBe(
      draftFingerprint(empty),
    );
  });
});

describe("cancelling", () => {
  it("does nothing when already cancelled", async () => {
    const outcome = await proposeGoals(orchard, [rtp("94")], refs(orchard), {
      signal: AbortSignal.abort(),
    });
    expect(outcome.kind).toBe("cancelled");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["the feasibility check", rtp("94"), false],
    ["the payout check", cherries(orchard, 5), true],
  ])("is told apart from a failure during %s", async (_, goal, payouts) => {
    const request = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn((_path: string, init?: RequestInit) => {
        expect(bodyOf(init).includes('"checkExactPayouts":true')).toBe(payouts);
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
          request.abort();
          // A request that ignores the signal would otherwise never settle.
          setTimeout(() => reject(new Error("not cancelled")), 50);
        });
      }),
    );
    const outcome = await proposeGoals(orchard, [goal], refs(orchard), {
      signal: request.signal,
    });
    expect(outcome.kind).toBe("cancelled");
  });

  it("leaves a timeout a failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.reject(new DOMException("Timed out", "TimeoutError")),
      ),
    );
    const outcome = await proposeGoals(orchard, [rtp("94")], refs(orchard), {
      signal: new AbortController().signal,
    });
    expect(outcome.kind).toBe("error");
  });
});

describe("a count that a goal set", () => {
  const stops = (symbol: string, count: number, reel = 1): Goal => ({
    goal: "reel-stops",
    reel,
    symbol: ref(orchard, symbol),
    stops: count,
  });
  const more: Goal = {
    goal: "symbol-frequency",
    symbol: ref(orchard, "cherry"),
    change: "more",
  };
  const perReel = (draft: LinesDraft) =>
    draft.strips.map((strip) => countStops(strip, "cherry"));
  const share = (draft: LinesDraft) => {
    const weights = new Map(cellWeightRows(draft));
    return (
      (weights.get("cherry") ?? 0) /
      [...weights.values()].reduce((sum, weight) => sum + weight, 0)
    );
  };

  it("holds through a rebalance that was asked for", async () => {
    const found = await proposal([stops("cherry", 5), rebalance]);
    expect(stopsOf(found.candidate, 0, "cherry")).toBe(5);
    expect(found.candidate.strips).not.toEqual(orchard.strips);
  });

  it("holds through a rebalance that was implied", async () => {
    const found = await proposal([stops("cherry", 5), rtp("96")]);
    expect(found.impliedRebalance).toBe(true);
    expect(stopsOf(found.candidate, 0, "cherry")).toBe(5);
  });

  it("holds more often through a rebalance", async () => {
    const without = await proposal([more]);
    const found = await proposal([more, rtp("96")]);
    expect(perReel(found.candidate)).toEqual(perReel(without.candidate));
  });

  it("holds a cell weight through a rebalance", async () => {
    const draft = decodeLinesDraft({ ...orchard, source: "independent" });
    const without = await proposal([more], draft);
    const found = await proposal([more, rtp("96")], draft);
    const weight = (game: LinesDraft) =>
      new Map(cellWeightRows(game)).get("cherry");
    expect(weight(found.candidate)).toBe(weight(without.candidate));
    expect(share(found.candidate)).toBeGreaterThan(share(draft));
    expect(found.candidate.symbols).toEqual(draft.symbols);
  });

  it("leaves the draft's own constraints as they were", async () => {
    const draft = decodeLinesDraft({
      ...orchard,
      reelConstraints: [{ reel: 1, counts: [{ symbolId: "bell", count: 2 }] }],
    });
    const found = await proposal([cherries(draft, 5), rtp("96")], draft);
    expect(found.candidate.reelConstraints).toEqual(draft.reelConstraints);
    expect(found.candidate.symbols).toEqual(draft.symbols);
  });

  it("comes out the same on Recalculate", async () => {
    const first = await proposal([stops("cherry", 5), rtp("96")]);
    const again = await recalculate(first, orchard);
    expect(again).toMatchObject({ candidate: first.candidate });
  });

  it("holds beside another count on the same reel", async () => {
    const found = await proposal([stops("cherry", 4), stops("lemon", 1)]);
    expect(stopsOf(found.candidate, 0, "cherry")).toBe(4);
    expect(stopsOf(found.candidate, 0, "lemon")).toBe(1);
  });

  it("is refused when two goals disagree", async () => {
    const outcome = await propose([stops("cherry", 4), stops("cherry", 5)]);
    expect(refusal(outcome)).toMatch(/Cherry/u);
  });

  it("keeps a new symbol's one stop on each reel", async () => {
    const found = await proposal([
      { goal: "symbol-add", name: "Crown", tier: "Premium" },
      rtp("96"),
    ]);
    found.candidate.strips.forEach((strip) =>
      expect(countStops(strip, "crown")).toBe(1),
    );
  });
});

describe("a new symbol that takes another's place", () => {
  const goals: readonly Goal[] = [
    { goal: "symbol-add", name: "Crown", tier: "Premium" },
    { goal: "symbol-remove", symbol: ref(orchard, "seven") },
  ];
  const crowns = (draft: LinesDraft) =>
    draft.strips.map((strip) => countStops(strip, "crown"));

  it("keeps the stops it took through a rebalance", async () => {
    const without = await proposal(goals);
    const found = await proposal([...goals, rtp("96")]);
    expect(crowns(found.candidate)).toEqual(crowns(without.candidate));
    expect(found.notes.join(" ")).not.toContain("one stop on each reel");
  });
});

describe("an award that a reply sets", () => {
  const setTo = (award: string, symbol = "cherry"): Goal => ({
    goal: "awards",
    edits: [{ symbol: ref(orchard, symbol), count: 5, award, mode: null }],
  });
  const paid = (draft: LinesDraft, symbol = "cherry") =>
    readPayCell(draft, { symbolId: symbol, count: 5 });

  it.each([
    ["asked for", rebalance],
    ["implied", rtp("96")],
  ])("holds through a rebalance that was %s", async (_, goal) => {
    const found = await proposal([setTo("10"), goal]);
    expect(paid(found.candidate)).toMatchObject({
      amount: "10",
      policy: "Locked",
    });
    // Locked as an award edit on its own leaves it, and no further.
    const alone = await proposal([setTo("10")]);
    expect(paid(found.candidate).rule).toEqual(paid(alone.candidate).rule);
    expect(found.candidate.reelConstraints).toEqual(orchard.reelConstraints);
  });

  it("holds together with a reel count", async () => {
    const found = await proposal([
      setTo("10"),
      cherries(orchard, 4),
      rtp("96"),
    ]);
    expect(paid(found.candidate).amount).toBe("10");
    expect(stopsOf(found.candidate, 0, "cherry")).toBe(4);
  });

  it("holds beside a symbol added with it", async () => {
    const found = await proposal([
      { goal: "symbol-add", name: "Crown", tier: "Premium" },
      setTo("120", "seven"),
      rtp("96"),
    ]);
    expect(paid(found.candidate, "seven").amount).toBe("120");
  });

  it("comes out the same on Recalculate", async () => {
    const first = await proposal([setTo("10"), rtp("96")]);
    expect(await recalculate(first, orchard)).toMatchObject({
      candidate: first.candidate,
    });
  });

  it("is refused when the target can't be reached with it", async () => {
    const message = refusal(await propose([setTo("100000"), rtp("96")]));
    expect(message).toMatch(/5 × Cherry paying 100000×/u);
    expect(message).toMatch(/96%/u);
  });
});
