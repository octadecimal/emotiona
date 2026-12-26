import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeEditorJson,
  encodeEditor,
  readEditor,
  revisionDefinition,
} from "../games/revision-client";
import { buildAllocationLedger } from "../model/lines-allocation";
import {
  decodeLinesDraft,
  draftDimensions,
  linesAuthoringJson,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { payRowIssues } from "../model/paytable-model";
import { countStops } from "../model/reel-constraints";
import { resolveLines } from "../round-contract/resolution";
import { feasibilityPlan } from "../runs/feasibility-client";
import { studioRegistry } from "../studio/production";
import { payoutsNotFound } from "../targets/test-rounds";
import { newGameFixtures, replySamples } from "./contract-files";
import type { Reply } from "./contract";
import { cases, summarize } from "./evaluation/run";
import { buildNewGame, templates } from "./new-game";
import type { BuiltGame, NewGameReply, NotBuilt } from "./new-game";
import { readReply } from "./validate";

/** What the feasibility service would say. Tests replace it as they need. */
let blockers: unknown[] = [];
/** What the payout check would say. */
let evidence: unknown[] = [];

const bodyOf = (init?: RequestInit) =>
  typeof init?.body === "string" ? init.body : "";

beforeEach(() => {
  blockers = [];
  evidence = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_path: string, init?: RequestInit) => {
      if (bodyOf(init).includes('"checkExactPayouts":true'))
        return Promise.resolve(
          Response.json({ exactPayoutEvidence: evidence }),
        );
      return Promise.resolve(
        Response.json({
          support: { method: "enumerated" },
          assessment: { blockers, coverageGaps: [], export: "blocked" },
          planHash: null,
        }),
      );
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

/** A recorded reply, read the way Studio reads a model's answer. */
function newGame(reply: unknown): NewGameReply {
  const read = readReply(JSON.stringify(reply), null);
  if (!read.ok) throw new Error(read.detail);
  const value: Reply = read.reply;
  if (value.kind !== "new-game") throw new Error("Not a new game.");
  return value;
}

async function built(reply: NewGameReply): Promise<BuiltGame> {
  const outcome = await buildNewGame(reply);
  if (outcome.kind !== "draft") throw new Error(JSON.stringify(outcome));
  return outcome;
}

async function refused(reply: NewGameReply): Promise<NotBuilt> {
  const outcome = await buildNewGame(reply);
  if (outcome.kind !== "refused") throw new Error("Expected a refusal.");
  return outcome;
}

/** The evaluation's requests for a new game, with all each recorded reply gives. */
const evaluation = cases.flatMap(({ name, game, expect, recorded, reply }) =>
  game === null ? [{ name, reply, expect: { ...expect, ...recorded } }] : [],
);

const samples = [
  ...replySamples.flatMap((sample) =>
    sample.problem === null &&
    "kind" in sample.reply.reply &&
    sample.reply.reply.kind === "new-game"
      ? [{ name: sample.name, reply: sample.reply }]
      : [],
  ),
  ...evaluation.filter(({ expect }) => expect.outcome === "draft"),
];

const recorded = (name: string) => {
  const entry = evaluation.find((item) => item.name === name);
  if (!entry) throw new Error(`No sample ${name}.`);
  return newGame(entry.reply);
};

const plain = recorded("plain low volatility game");

/** The symbols of Orchard Lines at 96%. */
const orchard: NewGameReply = {
  ...plain,
  symbols: orchardLines.symbols.map(({ name, tier }) => ({ name, tier })),
  rtp: "96",
};

/** The planned payouts no round of a draft turns up for. */
function notFound(draft: LinesDraft) {
  const planned = buildAllocationLedger(draft.targets).ranges.flatMap(
    ({ exacts }) => exacts.map(({ payout }) => Number(payout)),
  );
  expect(planned).not.toEqual([]);
  return payoutsNotFound({ ...draft, cap: Number(draft.targets.cap) }, planned);
}

describe("a new game from a reply", () => {
  it.each(samples)(
    "makes a draft from $name that passes the checks, saves and reopens",
    async ({ reply }) => {
      const { draft } = await built(newGame(reply));

      expect(decodeLinesDraft(draft)).toEqual(draft);
      expect(draftDimensions(draft)).toEqual({ reels: 5, rows: 3 });
      expect([...payRowIssues(draft)]).toEqual([]);
      expect(draft.lockedStops ?? []).toEqual([]);
      // Saved and reopened with the games client's own encoder and decoder.
      const reopened = await readEditor({
        editor: encodeEditor(draft),
        definition: await revisionDefinition(draft),
      });
      expect(reopened).toEqual(draft);
      expect(decodeEditorJson(encodeEditor(draft))).toEqual(draft);
      // Resolves to the executable math that play and export use.
      await expect(
        resolveLines(linesAuthoringJson(reopened)),
      ).resolves.toMatchObject({ mathHash: expect.any(String) as string });
    },
  );

  it.each(evaluation)(
    "gives the recorded outcome for $name",
    async ({ reply, expect: wanted }) => {
      const outcome = await buildNewGame(newGame(reply));
      if (wanted.outcome === "refused") {
        expect(outcome).toMatchObject({
          kind: "refused",
          template: { id: wanted.template },
        });
        return;
      }
      if (outcome.kind !== "draft") throw new Error(JSON.stringify(outcome));
      expect(summarize(outcome)).toEqual(wanted);
    },
  );

  it("builds the same game from the same reply", async () => {
    const reply = recorded("both features");
    expect((await built(reply)).draft).toEqual((await built(reply)).draft);
  });

  it("uses the names, lines and tiers the reply gives", async () => {
    const { draft, name } = await built(plain);
    expect(name).toBe("Calm Orchard");
    expect(draft.symbols.map((symbol) => [symbol.name, symbol.tier])).toEqual(
      plain.symbols.map((symbol) => [symbol.name, symbol.tier]),
    );
    expect(draft.lines).toHaveLength(10);
    expect(draft.symbols.map(({ icon }) => icon).slice(0, 2)).toEqual([
      "🍒",
      "🍋",
    ]);
  });

  it("gives unfamiliar symbols an initial and their own starter colour", async () => {
    const { draft } = await built(recorded("unfamiliar names"));
    expect(draft.symbols.map(({ icon }) => icon)).toEqual([
      "S",
      "A",
      "C",
      "T",
      "P",
      "K",
    ]);
    expect(new Set(draft.symbols.map(({ color }) => color)).size).toBe(6);
  });

  it("brings the base game near its target return", async () => {
    const { figures } = await built(plain);
    expect(figures.natural?.rtp).toBeGreaterThan(0.91);
    expect(figures.natural?.rtp).toBeLessThan(0.97);
    expect(figures.targets).toMatchObject({ rtp: "94%", volatility: "low" });
  });

  it.each(samples)("can pay every payout $name plans", async ({ reply }) => {
    const { draft } = await built(newGame(reply));
    expect(notFound(draft)).toEqual([]);
  });

  it.each([
    { lines: 100, volatility: "medium" },
    { lines: 100, volatility: "high" },
    { lines: 243, volatility: "low" },
    { lines: 243, volatility: "medium" },
  ] as const)(
    "makes no game of $lines lines and $volatility volatility that can't pay",
    async (asked) => {
      const outcome = await buildNewGame({ ...orchard, ...asked });
      if (outcome.kind === "refused") {
        expect(outcome.reason).toMatch(/^Studio couldn't find awards/);
        return;
      }
      if (outcome.kind !== "draft") throw new Error(JSON.stringify(outcome));
      expect(notFound(outcome.draft)).toEqual([]);
    },
  );

  it("refuses a game that no awards let pay its plan", async () => {
    const { reason } = await refused({
      ...plain,
      symbols: plain.symbols.slice(1, 3),
      volatility: "high",
      lines: 1,
    });
    expect(reason).toMatch(
      /^Studio couldn't find awards for this game that pay .*×, which its volatility plans\. Try more symbols/,
    );
  });

  it("refuses paylines it can't bring to the target", async () => {
    const outcome = await refused({
      ...plain,
      symbols: plain.symbols.slice(0, 2),
      lines: 5,
    });
    expect(outcome.reason).toMatch(/bring the base game close to 94%/);
  });

  it("says what the instant figures leave out", async () => {
    // On target with no features, there is nothing to explain.
    const { figures, figureNotes } = await built(plain);
    expect(figures.natural?.rtp).toBeCloseTo(0.94, 4);
    expect(figureNotes).toEqual([]);
    const featured = await built(recorded("both features"));
    expect(featured.figureNotes).toEqual([
      "Studio’s instant synthesis doesn’t model Free Spins and Hold & Spin, so this RTP leaves them out.",
    ]);
    expect(featured.figures.natural?.estimate).toBe(true);
  });

  it("keeps payout warnings apart from what it says of the build", async () => {
    evidence = [{ method: "impossible", payout: "0" }];
    const { warnings, payoutWarnings } = await built(plain);
    expect(warnings).toEqual([]);
    expect(payoutWarnings).toEqual([
      "Base · No win (0×) is impossible with this game.",
    ]);
  });

  it("sets up the features as asked, with triggers that can happen", async () => {
    const { draft } = await built(recorded("both features"));
    expect(draft.freeSpins).toMatchObject({
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 10,
      retriggerSpins: 5,
      initialMultiplier: 2,
    });
    expect(draft.holdSpin).toMatchObject({
      entryThreshold: 5,
      initialSpins: 3,
    });
    expect(draft.holdSpin?.symbolId).not.toBe(draft.freeSpins?.symbolId);

    const high = await built(recorded("hold and spin with a high trigger"));
    const trigger = high.draft.holdSpin?.symbolId ?? "";
    // Six on a five-reel grid needs two of the symbol together on a reel.
    for (const strip of high.draft.strips) {
      expect(countStops(strip, trigger)).toBeGreaterThanOrEqual(2);
      expect(
        strip.some(
          (id, stop) =>
            id === trigger && strip[(stop + 1) % strip.length] === trigger,
        ),
      ).toBe(true);
    }
  });

  it.each([
    ["another grid", { rows: 4 }, /five reels of three rows/],
    ["ways wins", { wins: "ways" }, /ways wins/],
    ["cluster wins", { wins: "cluster" }, /cluster wins/],
    ["too few symbols", { symbols: plain.symbols.slice(0, 1) }, /at least/],
    [
      "too many symbols",
      {
        symbols: Array.from({ length: 13 }, (_, index) => ({
          name: "A".repeat(index + 1),
          tier: "Low",
        })),
      },
      /at most/,
    ],
    [
      "duplicate names",
      { symbols: [...plain.symbols, { name: " CHERRY ", tier: "Low" }] },
      /already a symbol called Cherry/,
    ],
    ["too many lines", { lines: 500 }, /paylines/],
    ["a return out of range", { rtp: "99" }, /between 92% and 98%/],
    [
      "a trigger the grid can't hold",
      { holdSpin: { trigger: 16, spins: null } },
      /can't fit/,
    ],
    [
      "a trigger the reels can't show",
      { holdSpin: { trigger: 15, spins: null } },
      /almost never start/,
    ],
    [
      "free spins that never end",
      {
        freeSpins: {
          trigger: 3,
          spins: 10,
          retrigger: 1,
          retriggerSpins: 20,
          multiplier: null,
        },
      },
      /never end/,
    ],
  ] as const)("refuses %s in plain words", async (_, patch, reason) => {
    const outcome = await refused({
      ...plain,
      ...patch,
    } as NewGameReply);
    expect(outcome.reason).toMatch(reason);
  });

  it("refuses what the feasibility check refuses", async () => {
    blockers = [{ code: "impossible-payout", payout: "1000000" }];
    const outcome = await refused(plain);
    expect(outcome.reason).toContain("can't be reached");
  });

  it("names the payouts the service finds impossible", async () => {
    blockers = [{ code: "impossible-payout", payout: "100000000" }];
    evidence = [{ payout: "100000000", method: "impossible" }];
    expect((await refused(plain)).reason).toBe(
      "Studio couldn't find awards for this game that pay 100×, which its volatility plans. Try more symbols, a different number of paylines or another volatility.",
    );
  });

  it("names every feature it leaves out", async () => {
    const { leftOut } = await built({
      ...plain,
      features: ["cascades", "wager-modes", "other"],
    });
    expect(leftOut).toEqual([
      "Cascades",
      "Ante bets and bonus buys",
      "Another feature you described",
    ]);
  });

  it("suggests templates Studio really offers", () => {
    for (const template of Object.values(templates))
      expect(
        studioRegistry.sources.find(({ id }) => id === template.id)?.name,
      ).toBe(template.name);
  });

  // The Rust tests play these drafts with the contract's own round engine.
  it("keeps the drafts the service tests play up to date", async () => {
    const lines: string[] = [];
    for (const { name, reply } of samples) {
      const { draft } = await built(newGame(reply));
      const plan = feasibilityPlan(buildAllocationLedger(draft.targets));
      lines.push(
        `{"name":${JSON.stringify(name)},"draft":${linesAuthoringJson(draft)},"plan":${JSON.stringify(plan)}}`,
      );
    }
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot(newGameFixtures);
  });
});

describe("cancelling a new game", () => {
  const stopped = { kind: "cancelled", message: "Cancelled." };

  it("does nothing when already cancelled", async () => {
    const outcome = await buildNewGame(plain, { signal: AbortSignal.abort() });
    expect(outcome).toEqual(stopped);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["the feasibility check", false],
    ["the payout check", true],
  ])("is told apart from a failure during %s", async (_, payouts) => {
    const request = new AbortController();
    const answer = vi.mocked(fetch).getMockImplementation();
    let passed: boolean | undefined;
    vi.mocked(fetch).mockImplementation((path, init) => {
      if (bodyOf(init).includes('"checkExactPayouts":true') !== payouts)
        return answer!(path, init);
      request.abort();
      passed = init?.signal?.aborted;
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    });
    const outcome = await buildNewGame(plain, { signal: request.signal });
    expect(outcome).toEqual(stopped);
    // The request itself was told to stop.
    expect(passed).toBe(true);
  });

  it("leaves a timeout a refusal", async () => {
    vi.mocked(fetch).mockRejectedValue(
      new DOMException("Timed out", "TimeoutError"),
    );
    const outcome = await buildNewGame(plain, {
      signal: new AbortController().signal,
    });
    expect(outcome).toMatchObject({
      kind: "refused",
      reason: expect.stringContaining("could not check feasibility") as string,
    });
  });
});

const spinning = (settings: {
  trigger?: number;
  spins?: number;
  retrigger?: number;
  retriggerSpins?: number;
  multiplier?: number;
}): NewGameReply => ({
  ...plain,
  freeSpins: {
    trigger: settings.trigger ?? null,
    spins: settings.spins ?? null,
    retrigger: settings.retrigger ?? null,
    retriggerSpins: settings.retriggerSpins ?? null,
    multiplier: settings.multiplier ?? null,
  },
});

const named = (...names: string[]): NewGameReply => ({
  ...plain,
  lines: 5,
  symbols: names.map((name) => ({ name, tier: "Low" })),
});

describe("names the games service accepts", () => {
  it.each([
    ["Night\nOrchard", "Night Orchard"],
    ["\u0007 Night \r\n\t\u0085 Orchard \u0000", "Night Orchard"],
    ["\n\u0001 ", null],
    ["é".repeat(400), "é".repeat(256)],
  ])("cleans the game name %j", async (name, expected) => {
    expect((await built({ ...plain, name })).name).toBe(expected);
  });

  it("cleans symbol names, and sees two that clean alike as one", async () => {
    const { draft } = await built(named("Sun\nFlower", "Moon", "Comet"));
    expect(draft.symbols.map(({ name }) => name)).toContain("Sun Flower");
    const twice = await refused(named("Sun Flower", "Sun\n\tflower", "Moon"));
    expect(twice.reason).toContain("already a symbol called");
  });
});

describe("refusals are worded for the chat", () => {
  const raw = /^Enter |Expected |Select |Invalid /;

  it.each([
    ["a long emoji name", named("🍒".repeat(25), "Moon", "Comet"), /too long/],
    ["an empty name", named("\n", "Moon", "Comet"), /needs a name/],
    ["no trigger", spinning({ trigger: 0 }), /trigger/],
    ["no spins", spinning({ spins: 0 }), /free spins/],
    ["too many spins", spinning({ spins: 20_000 }), /free spins/],
    ["no extra spins", spinning({ retriggerSpins: -1 }), /extra spins/],
    ["no multiplier", spinning({ multiplier: 0 }), /multiplier/],
    ["no paylines", { ...plain, lines: 0 }, /payline/],
    [
      "no hold spins",
      { ...plain, holdSpin: { trigger: null, spins: 0 } },
      /Hold & Spin/,
    ],
    [
      "a payback that is no number",
      { ...plain, rtp: "lots" },
      /between 92% and 98%/,
    ],
  ])("for %s", async (_, reply, wanted) => {
    const { reason } = await refused(reply);
    expect(reason).toMatch(wanted);
    expect(reason).not.toMatch(raw);
  });
});

describe("features a round can finish", () => {
  it.each([
    spinning({ trigger: 3, spins: 100, retrigger: 3, retriggerSpins: 100 }),
    spinning({ trigger: 3, spins: 500, retrigger: 6, retriggerSpins: 500 }),
    spinning({ spins: 1000, retrigger: 3, retriggerSpins: 12 }),
    // Rare, but one retrigger alone is too long for a round.
    spinning({ spins: 10, retrigger: 5, retriggerSpins: 2000 }),
  ])("refuses Free Spins too long for a round: %#", async (reply) => {
    const { reason } = await refused(reply);
    expect(reason).toMatch(/Free Spins/);
    expect(reason).toMatch(/Ask for/);
  });

  it("refuses Hold & Spin too long for a round", async () => {
    const reply = { ...plain, holdSpin: { trigger: null, spins: 1000 } };
    expect((await refused(reply)).reason).toMatch(/Hold & Spin.*Ask for/);
  });

  it.each([6, 15])(
    "refuses a retrigger of %i that practically never comes",
    async (retrigger) => {
      const { reason } = await refused(spinning({ trigger: 3, retrigger }));
      expect(reason).toMatch(/almost never retrigger/);
    },
  );
});
