import { expect, it } from "vitest";
import { composedEvaluatorVersion } from "../round-contract/composed";
import { resolveLines, resolveLinesMath } from "../round-contract/resolution";
import {
  fullLayoutFor,
  isFullLayout,
  topologyEvaluatorVersion,
} from "../round-contract/topology";
import { classicWinRules } from "../round-contract/win-rules";
import { createStudioDraft } from "./draft";
import {
  changeSymbolParticipation,
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
  draftDimensions,
  holdSpinModeId,
  linesAuthoringJson,
  linesMode,
  reelHeightFor,
  resizeDraftDimensions,
  symbolReferences,
  withoutFreeSpins,
  withoutHoldSpin,
} from "./lines-draft";
import { orchardLines } from "./lines-starter";
import { orchardFreeSpins } from "./orchard-free-spins";
import { defaultAnteBetMode, defaultBuyBonusMode } from "./wager-modes";
import {
  detachAllSections,
  editModeSection,
  overrideSection,
  resolveModeDraft,
  revertSection,
} from "./mode-overrides";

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

it("computes fullLayoutFor and isFullLayout across arbitrary dimensions", () => {
  const full6x4 = fullLayoutFor({ reels: 6, rows: 4 });
  expect(full6x4).toEqual({ heights: [4, 4, 4, 4, 4, 4], inactive: [] });
  expect(isFullLayout(full6x4, { reels: 6, rows: 4 })).toBe(true);
  expect(isFullLayout(undefined, { reels: 6, rows: 4 })).toBe(true);
  expect(
    isFullLayout(
      { heights: [4, 4, 4, 4, 4, 4], inactive: [[2, 3]] },
      { reels: 6, rows: 4 },
    ),
  ).toBe(false);
  expect(
    isFullLayout(
      { heights: [3, 4, 4, 4, 4, 4], inactive: [] },
      { reels: 6, rows: 4 },
    ),
  ).toBe(false);
});

function parseWire(json: string): Record<string, unknown> {
  return JSON.parse(json) as Record<string, unknown>;
}

it("routes 5x3 base-only topology rules without layout to v8 while keeping explicit-layout v6 and classic v1", () => {
  const starter = decodeLinesDraft(orchardLines);
  expect(parseWire(linesAuthoringJson(starter)).evaluatorVersion).toBe(1);

  const waysRule = {
    id: "ways-1",
    kind: "ways" as const,
    direction: "left-to-right" as const,
    minimum: 3,
    priority: 10,
    exclusive: false,
    overlap: true,
    within: "highest" as const,
    symbols: ["cherry"],
    awards: [{ count: 3, amount: "2000000" }],
  };

  // Explicit layout on 5x3 base-only stays on v6
  const v6Draft = decodeLinesDraft({
    ...starter,
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      layout: fullLayoutFor({ reels: 5, rows: 3 }),
      rules: [waysRule],
    },
  });
  const v6Wire = parseWire(linesAuthoringJson(v6Draft));
  expect(v6Wire.evaluatorVersion).toBe(topologyEvaluatorVersion);
  expect(v6Draft.winRules?.layout).toEqual(
    fullLayoutFor({ reels: 5, rows: 3 }),
  );

  // Omitted layout on 5x3 base-only Ways/Cluster/Pattern routes to v8 without emitting layout
  const v8WaysDraft = decodeLinesDraft({
    ...starter,
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [waysRule],
    },
  });
  const v8Wire = parseWire(linesAuthoringJson(v8WaysDraft));
  expect(v8Wire.evaluatorVersion).toBe(composedEvaluatorVersion);
  expect(v8Wire.layout).toBeUndefined();
  expect(v8WaysDraft.winRules?.layout).toBeUndefined();
  expect(
    resolveLinesMath(linesAuthoringJson(v8WaysDraft)).evaluatorVersion,
  ).toBe(composedEvaluatorVersion);
});

it("serializes non-5x3 drafts to v8, omits full-rectangular layout, and supports >15 feature thresholds", () => {
  const starter = decodeLinesDraft(orchardLines);
  const resized6x4 = resizeDraftDimensions(starter, { reels: 6, rows: 4 });
  expect(draftDimensions(resized6x4)).toEqual({ reels: 6, rows: 4 });
  expect(resized6x4.winRules).toBeUndefined();
  const wire6x4 = parseWire(linesAuthoringJson(resized6x4));
  expect(wire6x4.evaluatorVersion).toBe(composedEvaluatorVersion);
  expect(wire6x4.dimensions).toEqual({ reels: 6, rows: 4 });
  expect(wire6x4.layout).toBeUndefined();
  expect(wire6x4.winRules).toEqual(classicWinRules);

  // Explicit full-rectangular layout on 6x4 is stripped on serialize and decode
  const withFullLayout = decodeLinesDraft({
    ...resized6x4,
    winRules: {
      ...classicWinRules,
      layout: fullLayoutFor({ reels: 6, rows: 4 }),
    },
  });
  expect(withFullLayout.winRules?.layout).toBeUndefined();
  expect(parseWire(linesAuthoringJson(withFullLayout)).layout).toBeUndefined();

  // 7x7 draft accepts Free Spins and Hold & Spin thresholds > 15 (up to 49) and steps up to 16384
  const resized7x7 = resizeDraftDimensions(starter, { reels: 7, rows: 7 });
  const bigFeature = decodeLinesDraft({
    ...resized7x7,
    winRules: classicWinRules,
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 20,
      retriggerThreshold: 25,
      initialSpins: 5000,
      retriggerSpins: 5000,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    holdSpin: {
      modeId: "hold-spin",
      priority: 50,
      symbolId: "diamond",
      entryThreshold: 18,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    modeOverrides: {
      "hold-spin": {
        gridEffects: defaultHoldSpinGridEffects("diamond"),
      },
    },
  });
  expect(bigFeature.freeSpins?.entryThreshold).toBe(20);
  expect(bigFeature.holdSpin?.entryThreshold).toBe(18);

  // Threshold above activeCells (49) is rejected
  expect(() =>
    decodeLinesDraft({
      ...bigFeature,
      freeSpins: { ...bigFeature.freeSpins!, entryThreshold: 50 },
    }),
  ).toThrow();
});

it("atomically migrates base and mode overrides on shrink, expand, staggered layouts, and undo/redo", () => {
  const starter = decodeLinesDraft(orchardLines);
  const big = resizeDraftDimensions(starter, { reels: 7, rows: 7 });
  const rich = decodeLinesDraft({
    ...big,
    awards: [
      ...big.awards,
      { symbolId: "diamond", count: 6, multiplier: "50" },
      { symbolId: "diamond", count: 7, multiplier: "100" },
    ],
    paytable: {
      increment: "0.1",
      rules: [
        { symbolId: "diamond", count: 6, policy: "Locked" },
        { symbolId: "diamond", count: 7, policy: "Locked" },
      ],
    },
    lockedStops: [
      { reel: 0, stop: 0 },
      { reel: 6, stop: 0 },
    ],
    reelConstraints: [
      { reel: 0, fixed: big.strips[0]!.length, counts: [] },
      { reel: 6, fixed: big.strips[6]!.length, counts: [] },
    ],
    reelWeights: [
      {
        reel: 0,
        rows: [
          {
            symbolId: "cherry",
            weight: 10,
            minSeparation: 0,
            maxStack: 4096,
            maxVisible: 7,
          },
        ],
      },
      {
        reel: 6,
        rows: [
          {
            symbolId: "cherry",
            weight: 10,
            minSeparation: 0,
            maxStack: 4096,
            maxVisible: 7,
          },
        ],
      },
    ],
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        ...classicWinRules.rules,
        {
          id: "scatter-big",
          kind: "scatter",
          direction: "left-to-right",
          minimum: 12,
          priority: 1,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["star"],
          awards: [
            { count: 12, amount: "3000000" },
            { count: 15, amount: "8000000" },
          ],
        },
        {
          id: "pattern-big",
          kind: "pattern",
          direction: "left-to-right",
          minimum: 4,
          priority: 2,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["bell"],
          awards: [{ count: 10, amount: "7000000" }],
          patterns: [
            [
              [0, 6],
              [1, 6],
              [2, 6],
              [3, 6],
              [4, 6],
              [5, 6],
              [6, 6],
              [5, 5],
              [6, 5],
              [6, 4],
            ],
          ],
        },
      ],
    },
    gridEffects: {
      repeat: "none",
      limit: 0,
      actions: [
        {
          id: "mark-corner",
          kind: "hold",
          select: { kind: "position", column: 6, row: 6 },
        },
      ],
    },
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 20,
      retriggerThreshold: 18,
      initialSpins: 5,
      retriggerSpins: 3,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    modeOverrides: {
      "free-spins": {
        reels: {
          source: "cyclic",
          strips: big.strips.map((s) => [...s]),
          lockedStops: [{ reel: 6, stop: 0 }],
          reelWeights: [
            {
              reel: 0,
              rows: [
                {
                  symbolId: "cherry",
                  weight: 10,
                  minSeparation: 0,
                  maxStack: 4096,
                  maxVisible: 7,
                },
              ],
            },
          ],
        },
        paytable: {
          awards: [
            { symbolId: "diamond", count: 3, multiplier: "2" },
            { symbolId: "diamond", count: 7, multiplier: "200" },
          ],
        },
        lines: [{ id: "fs-diag", rows: [0, 1, 2, 3, 4, 5, 6] }],
        gridEffects: {
          repeat: "none",
          limit: 0,
          actions: [
            {
              id: "fs-hold",
              kind: "hold",
              select: { kind: "position", column: 6, row: 5 },
            },
          ],
        },
      },
    },
  });

  // Shrink 7x7 -> 3x3 through StudioDraft history to verify single-step undo/redo
  const studio = createStudioDraft(rich, decodeLinesDraft, "base");
  studio.edit("Resize to 3×3", (value) =>
    resizeDraftDimensions(value, { reels: 3, rows: 3 }),
  );
  const shrunk = studio.revision.get().value;
  expect(draftDimensions(shrunk)).toEqual({ reels: 3, rows: 3 });
  expect(shrunk.strips).toHaveLength(3);
  expect(shrunk.lockedStops).toEqual([{ reel: 0, stop: 0 }]);
  expect(shrunk.reelConstraints?.map((c) => c.reel)).toEqual([0]);
  expect(shrunk.reelWeights?.[0]?.rows[0]?.maxVisible).toBe(3);
  expect(shrunk.awards.every((a) => a.count <= 3)).toBe(true);
  expect(shrunk.paytable?.rules.every((r) => r.count <= 3)).toBe(true);

  // Scatter rule clamped minimum to 9 (activeCells) and seeded fallback preserving lowest prior amount
  const scatter = shrunk.winRules?.rules.find((r) => r.id === "scatter-big");
  expect(scatter?.minimum).toBe(9);
  expect(scatter?.awards).toEqual([{ count: 9, amount: "3000000" }]);

  // Pattern rule pruned out-of-bounds pattern/award and seeded a valid active pattern at minimum=4
  const patternRule = shrunk.winRules?.rules.find(
    (r) => r.id === "pattern-big",
  );
  expect(patternRule?.minimum).toBe(4);
  expect(patternRule?.awards).toEqual([{ count: 4, amount: "7000000" }]);
  expect(patternRule?.patterns).toHaveLength(1);
  expect(patternRule?.patterns?.[0]).toHaveLength(4);

  // Position selector snapped in-bounds and unused refill omitted
  expect(shrunk.gridEffects?.refill).toBeUndefined();
  expect(shrunk.gridEffects?.actions[0]?.select).toEqual({
    kind: "position",
    column: 2,
    row: 2,
  });

  // Feature thresholds clamped to 9
  expect(shrunk.freeSpins?.entryThreshold).toBe(9);
  expect(shrunk.freeSpins?.retriggerThreshold).toBe(9);

  // Child mode override migrated atomically too
  const fsOverride = shrunk.modeOverrides?.["free-spins"];
  expect(fsOverride?.reels?.strips).toHaveLength(3);
  expect(fsOverride?.reels?.lockedStops).toEqual([]);
  expect(fsOverride?.reels?.reelWeights?.[0]?.rows[0]?.maxVisible).toBe(3);
  expect(fsOverride?.paytable?.awards).toEqual([
    { symbolId: "diamond", count: 3, multiplier: "2" },
  ]);
  expect(fsOverride?.lines?.[0]?.rows).toEqual([0, 1, 2]);
  expect(fsOverride?.gridEffects?.actions[0]?.select).toEqual({
    kind: "position",
    column: 2,
    row: 2,
  });

  // Single-step Undo/Redo round-trip
  studio.undo();
  expect(studio.revision.get().value).toBe(rich);
  studio.redo();
  expect(studio.revision.get().value).toBe(shrunk);

  // Staggered layout [3, 4, 5, 4, 3] with inactive cell [2, 4] and mode-overrides sync
  const staggered = resizeDraftDimensions(
    rich,
    { reels: 5, rows: 5 },
    { heights: [3, 4, 5, 4, 3], inactive: [[2, 4]] },
  );
  expect(staggered.winRules?.layout).toEqual({
    heights: [3, 4, 5, 4, 3],
    inactive: [[2, 4]],
  });
  expect(reelHeightFor(staggered, 0)).toBe(3);
  expect(reelHeightFor(staggered, 2)).toBe(5);
  expect(staggered.lines.every((l) => l.rows.length === 5)).toBe(true);

  // mode-overrides keeps game-wide dimensions & layout synchronized across override/edit/detach/revert
  const withWinOverride = overrideSection(staggered, "free-spins", "winRules");
  expect(
    resolveModeDraft(withWinOverride, "free-spins").draft.dimensions,
  ).toEqual({ reels: 5, rows: 5 });
  expect(
    resolveModeDraft(withWinOverride, "free-spins").draft.winRules?.layout,
  ).toEqual(staggered.winRules?.layout);
  const editedChild = editModeSection(
    withWinOverride,
    "free-spins",
    "winRules",
    (modeDraft) => ({
      ...modeDraft,
      winRules: { ...modeDraft.winRules!, between: "highest" },
    }),
  );
  expect(editedChild.winRules?.layout).toEqual(staggered.winRules?.layout);
  expect(
    resolveModeDraft(editedChild, "free-spins").draft.winRules?.layout,
  ).toEqual(staggered.winRules?.layout);
  const detached = detachAllSections(editedChild, "free-spins");
  const reverted = revertSection(detached, "free-spins", "winRules");
  expect(resolveModeDraft(reverted, "free-spins").draft.dimensions).toEqual({
    reels: 5,
    rows: 5,
  });

  // Clearing staggered layout back to full rectangular omits layout
  const restoredFull = resizeDraftDimensions(
    staggered,
    { reels: 5, rows: 5 },
    fullLayoutFor({ reels: 5, rows: 5 }),
  );
  expect(restoredFull.winRules?.layout).toBeUndefined();
});

it("rejects resize when expanded grid causes u64 payout overflow without mutating the draft", () => {
  const starter = decodeLinesDraft(orchardLines);
  // A ways rule near u64::MAX on 5x3 (maxWays = 3^5 = 243) overflows u64 when resized to 8x8 (maxWays = 8^8)
  const nearMax = ((1n << 64n) - 1n) / 500n;
  const waysDraft = decodeLinesDraft({
    ...starter,
    winRules: {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          id: "big-ways",
          kind: "ways",
          direction: "left-to-right",
          minimum: 5,
          priority: 1,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["diamond"],
          awards: [{ count: 5, amount: nearMax.toString() }],
        },
      ],
    },
  });
  expect(() => resizeDraftDimensions(waysDraft, { reels: 8, rows: 8 })).toThrow(
    /payout limit/iu,
  );
  expect(draftDimensions(waysDraft)).toEqual({ reels: 5, rows: 3 });
});

it("validates wagerModes, activeWagerModeId, and wagerTargets in decodeLinesDraft and emits canonical v8 JSON", () => {
  const base = decodeLinesDraft(orchardFreeSpins);
  const standardJson = linesAuthoringJson(base);

  const ante = {
    ...defaultAnteBetMode(),
    triggerOverrides: { "free-spins": 2 },
  };
  const buyFs = defaultBuyBonusMode("free-spins");
  const buyHs = defaultBuyBonusMode(holdSpinModeId);

  const withDualFeatures = decodeLinesDraft({
    ...base,
    holdSpin: {
      modeId: holdSpinModeId,
      priority: 50,
      symbolId: "bell",
      entryThreshold: 3,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    modeOverrides: {
      ...base.modeOverrides,
      [holdSpinModeId]: {
        gridEffects: defaultHoldSpinGridEffects("bell"),
      },
    },
    wagerModes: [ante, buyFs, buyHs],
    activeWagerModeId: ante.id,
    wagerTargets: {
      [ante.id]: base.targets,
      [buyFs.id]: base.targets,
    },
  });

  // Standard 1× JSON (explicit "base") is 100% unchanged when no extra features are added
  const singleFeatureWager = decodeLinesDraft({
    ...base,
    wagerModes: [ante, buyFs],
    activeWagerModeId: buyFs.id,
  });
  expect(linesAuthoringJson(singleFeatureWager, linesMode.id)).toBe(
    standardJson,
  );

  // Ante Bet emits Evaluator 8 with modeId = ante.id, parent = "base", trigger.from = [ante.id], triggerOverrides applied
  const anteParsed = JSON.parse(
    linesAuthoringJson(withDualFeatures, ante.id),
  ) as {
    evaluatorVersion: number;
    modeId: string;
    wagerMode: { kind: string; id: string; cost: string };
    features: {
      modeId: string;
      trigger: { from: string[]; entryThreshold: number };
    }[];
    modes: { id: string; parent?: string }[];
  };
  expect(anteParsed.evaluatorVersion).toBe(8);
  expect(anteParsed.modeId).toBe(ante.id);
  expect(anteParsed.wagerMode).toEqual({
    kind: "ante-bet",
    id: ante.id,
    cost: ante.cost,
  });
  expect(anteParsed.modes.map((m) => m.id)).toEqual([
    "base",
    ante.id,
    "free-spins",
    holdSpinModeId,
  ]);
  for (const child of anteParsed.modes.slice(1)) {
    expect(child.parent).toBe("base");
  }
  const anteFs = anteParsed.features.find((f) => f.modeId === "free-spins")!;
  expect(anteFs.trigger.from).toEqual([ante.id]);
  expect(anteFs.trigger.entryThreshold).toBe(2);

  // Buy Bonus enforces canonical single-feature hygiene (pruning sibling Hold & Spin)
  const buyParsed = JSON.parse(
    linesAuthoringJson(withDualFeatures, buyFs.id),
  ) as {
    evaluatorVersion: number;
    modeId: string;
    wagerMode: {
      kind: string;
      id: string;
      cost: string;
      featureModeId: string;
    };
    features: { modeId: string }[];
    modes: { id: string }[];
  };
  expect(buyParsed.evaluatorVersion).toBe(8);
  expect(buyParsed.modeId).toBe("base");
  expect(buyParsed.wagerMode).toEqual({
    kind: "buy-bonus",
    id: buyFs.id,
    cost: buyFs.cost,
    featureModeId: "free-spins",
  });
  expect(buyParsed.features.map((f) => f.modeId)).toEqual(["free-spins"]);
  expect(buyParsed.modes.map((m) => m.id)).toEqual(["base", "free-spins"]);

  // Disabling Hold & Spin cleans up orphaned Buy Hold & Spin cleanly
  const afterDisableHs = decodeLinesDraft(withoutHoldSpin(withDualFeatures));
  expect(afterDisableHs.wagerModes?.map((m) => m.id)).toEqual([
    ante.id,
    buyFs.id,
  ]);
  // Disabling Free Spins cleans up orphaned Buy Free Spins & triggerOverrides
  const afterDisableFs = decodeLinesDraft(withoutFreeSpins(afterDisableHs));
  expect(afterDisableFs.wagerModes?.map((m) => m.id)).toEqual([ante.id]);
  expect(
    afterDisableFs.wagerModes?.[0]?.kind === "ante-bet"
      ? afterDisableFs.wagerModes[0].triggerOverrides
      : undefined,
  ).toBeUndefined();

  // Validation rejects invalid costs, duplicate IDs, "base" collision, disabled feature ref, bad activeWagerModeId
  expect(() =>
    decodeLinesDraft({
      ...base,
      wagerModes: [{ ...ante, cost: "500000" }],
    }),
  ).toThrow(/between 1× and 10,000×/u);
  expect(() =>
    decodeLinesDraft({
      ...base,
      wagerModes: [{ ...ante, id: "base" }],
    }),
  ).toThrow(/must differ from “base”/u);
  expect(() =>
    decodeLinesDraft({
      ...base,
      wagerModes: [ante, { ...ante }],
    }),
  ).toThrow(/Duplicate wager mode ID/u);
  expect(() =>
    decodeLinesDraft({
      ...base,
      wagerModes: [defaultBuyBonusMode(holdSpinModeId)],
    }),
  ).toThrow(/disabled feature mode/u);
  expect(() =>
    decodeLinesDraft({
      ...base,
      wagerModes: [{ ...ante, enabled: false }],
      activeWagerModeId: ante.id,
    }),
  ).toThrow(/enabled wager mode/u);
  expect(() =>
    decodeLinesDraft({
      ...base,
      wagerModes: [{ ...ante, triggerOverrides: { "free-spins": 16 } }],
    }),
  ).toThrow(/whole number from 1 to 15/u);
});

it("clamps Ante Bet triggerOverrides on resizeDraftDimensions and remaps Ante Bet overrides on changeSymbolParticipation", () => {
  const base = decodeLinesDraft(orchardFreeSpins);
  const ante = {
    ...defaultAnteBetMode(),
    triggerOverrides: { "free-spins": 14 },
  };
  const withAnte = decodeLinesDraft({
    ...base,
    wagerModes: [ante],
    activeWagerModeId: ante.id,
    modeOverrides: {
      ...base.modeOverrides,
      [ante.id]: {
        reels: {
          source: "cyclic",
          strips: base.strips.map((s) => [...s]),
        },
      },
    },
  });

  // Resize 5×3 (15 cells) -> 3×3 (9 cells): triggerOverrides clamped to 9, modeOverrides[ante.id] resized to 3 reels
  const resized = resizeDraftDimensions(withAnte, { reels: 3, rows: 3 });
  const resizedAnte = resized.wagerModes?.find((m) => m.id === ante.id);
  expect(
    resizedAnte?.kind === "ante-bet" ? resizedAnte.triggerOverrides : undefined,
  ).toEqual({ "free-spins": 9 });
  expect(resized.modeOverrides?.[ante.id]?.reels?.strips).toHaveLength(3);

  // changeSymbolParticipation remaps symbols inside modeOverrides[ante.id] and preserves wagerModes
  const remapped = decodeLinesDraft(
    changeSymbolParticipation(withAnte, "plum", "disable", "cherry"),
  );
  expect(remapped.wagerModes).toEqual(withAnte.wagerModes);
  expect(
    remapped.modeOverrides?.[ante.id]?.reels?.strips.every(
      (strip) => !strip.includes("plum"),
    ),
  ).toBe(true);
});
