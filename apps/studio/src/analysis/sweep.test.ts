import { describe, expect, it, vi } from "vitest";
import { classicWinRules } from "../round-contract/win-rules";
import { createStudioDraft } from "../studio-preview/draft";
import {
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
  linesAuthoringJson,
  type LinesDraft,
} from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { resolveModeDraft } from "../studio-preview/mode-overrides";
import { editPay } from "../studio-preview/paytable-model";
import { countStops } from "../studio-preview/reel-constraints";
import { cellWeightRows } from "../studio-preview/reel-source";
import {
  adoptSweepPoint,
  maxSweepPoints,
  prepareSweep,
  runSweep,
  sweepParameters,
  sweepPointCounts,
  type SweepParameter,
} from "./sweep";

const cell = { symbolId: "cherry", count: 5 };
const neighbor = { symbolId: "cherry", count: 4 };
const source = decodeLinesDraft(
  editPay(orchardLines, neighbor, {
    policy: "Locked",
    increment: "",
    amount: "0.5",
    min: "",
    max: "",
    preference: "amount",
  }),
);

function findParam(
  draft: LinesDraft,
  key: string,
  modeId?: string,
): SweepParameter {
  const match = sweepParameters(draft, modeId).find(
    (param) => param.key === key,
  );
  if (!match) {
    throw new Error(
      `Expected sweep parameter ${key} in mode ${modeId ?? "base"}`,
    );
  }
  return match;
}

function evaluator8Draft(): LinesDraft {
  return decodeLinesDraft({
    ...orchardLines,
    winRules: {
      ...classicWinRules,
      rules: [
        ...classicWinRules.rules,
        {
          id: "scatter-bonus",
          kind: "scatter",
          direction: "left-to-right",
          minimum: 3,
          priority: 10,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["star"],
          awards: [
            { count: 3, amount: "2000000" },
            { count: 4, amount: "10000000" },
          ],
        },
        {
          id: "ways-fruit",
          kind: "ways",
          direction: "left-to-right",
          minimum: 3,
          priority: 5,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["cherry"],
          awards: [{ count: 3, amount: "1500000" }],
        },
      ],
    },
    freeSpins: {
      modeId: "free-spins",
      symbolId: "star",
      entryThreshold: 3,
      retriggerThreshold: 3,
      initialSpins: 8,
      retriggerSpins: 4,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    holdSpin: {
      modeId: "hold-spin",
      priority: 50,
      symbolId: "diamond",
      entryThreshold: 4,
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    },
    gridEffects: {
      repeat: "cascade",
      limit: 3,
      refill: [
        ["cherry", 10],
        ["lemon", 11],
        ["star", 3],
      ],
      actions: [
        {
          id: "clear-win",
          kind: "remove",
          select: { kind: "symbol", id: "cherry" },
        },
      ],
    },
    modeOverrides: {
      "hold-spin": {
        gridEffects: defaultHoldSpinGridEffects("diamond"),
      },
    },
  });
}

describe("paytable award sweeps, quantization, boundary grids, and adoption", () => {
  it("exports supported point count presets and maxSweepPoints", () => {
    expect(sweepPointCounts).toEqual([3, 5, 7, 9]);
    expect(maxSweepPoints).toBe(10);
  });

  it("prepares isolated paytable values, anchors untouched center, and excludes locked cells", () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const revision = draft.revision.get();
    const param = findParam(revision.value, "paytable:cherry:5");
    expect(
      sweepParameters(revision.value).some(
        (item) => item.key === "paytable:cherry:4",
      ),
    ).toBe(false);

    const study = prepareSweep(revision, param, "0.9", "1.1", 3, 64);
    const [low, center, high] = study.points;
    expect(study.seedCost).toBe(192);
    expect(study.centerIndex).toBe(1);
    expect(study.deduplicated).toBe(false);
    expect(center?.value).toBe("1");
    expect(center?.valueLabel).toBe("1×");
    expect(center?.authoring).toBe(linesAuthoringJson(revision.value));
    expect(low?.authoring).not.toEqual(high?.authoring);
    expect(prepareSweep(revision, param, "0.9", "1.1", 3, 64)).toEqual(study);
    expect(draft.revision.get()).toBe(revision);

    // Passing a stale descriptor for a locked cell must still throw.
    expect(param.kind).toBe("paytable-award");
    if (param.kind !== "paytable-award")
      throw new Error("Expected paytable award");
    const lockedParam: SweepParameter = {
      ...param,
      key: "paytable:cherry:4",
      cell: neighbor,
    };
    expect(() =>
      prepareSweep(revision, lockedParam, "0.4", "0.6", 3, 64),
    ).toThrow(/locked/iu);

    // Violating peer match order fails decode/apply validation synchronously.
    expect(() => prepareSweep(revision, param, "0.4", "1.1", 3, 64)).toThrow();
  });

  it("quantizes paytable points to cell.increment, rejects off-increment bounds, and deduplicates narrow grids", () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const revision = draft.revision.get();
    const param = findParam(revision.value, "paytable:cherry:5");
    expect(param.increment).toBe("0.1");

    // Off-increment bounds are rejected.
    expect(() => prepareSweep(revision, param, "0.95", "1.1", 3, 64)).toThrow(
      /increment/iu,
    );
    expect(() => prepareSweep(revision, param, "0.9", "1.15", 3, 64)).toThrow(
      /increment/iu,
    );

    // Narrow range [0.9, 1.1] with step 0.1 requesting 7 or 9 points deduplicates cleanly to 3 points.
    const deduped = prepareSweep(revision, param, "0.9", "1.1", 9, 64);
    expect(deduped.points.map((p) => p.value)).toEqual(["0.9", "1", "1.1"]);
    expect(deduped.centerIndex).toBe(1);
    expect(deduped.requestedPointCount).toBe(9);
    expect(deduped.deduplicated).toBe(true);
    expect(deduped.seedCost).toBe(192);

    // Wider range [0.6, 1.4] with 5 points produces 5 exact increment-aligned points.
    const fivePoint = prepareSweep(revision, param, "0.6", "1.4", 5, 64);
    expect(fivePoint.points.map((p) => p.value)).toEqual([
      "0.6",
      "0.8",
      "1",
      "1.2",
      "1.4",
    ]);
    expect(fivePoint.centerIndex).toBe(2);
    expect(fivePoint.deduplicated).toBe(false);
  });

  it("supports boundary sweeps where lower === current or upper === current", () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const revision = draft.revision.get();
    const param = findParam(revision.value, "paytable:cherry:5");

    const lowerBoundary = prepareSweep(revision, param, "1", "1.4", 5, 64);
    expect(lowerBoundary.centerIndex).toBe(0);
    expect(lowerBoundary.points.map((p) => p.value)).toEqual([
      "1",
      "1.1",
      "1.2",
      "1.3",
      "1.4",
    ]);
    expect(lowerBoundary.points[0]?.authoring).toBe(
      linesAuthoringJson(revision.value),
    );

    const upperBoundary = prepareSweep(revision, param, "0.6", "1", 5, 64);
    expect(upperBoundary.centerIndex).toBe(4);
    expect(upperBoundary.points.map((p) => p.value)).toEqual([
      "0.6",
      "0.7",
      "0.8",
      "0.9",
      "1",
    ]);
    expect(upperBoundary.points[4]?.authoring).toBe(
      linesAuthoringJson(revision.value),
    );
  });

  it("adopts only completed non-center points against the same revision and supports single-step undo/redo", () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const revision = draft.revision.get();
    const param = findParam(revision.value, "paytable:cherry:5");
    const study = prepareSweep(revision, param, "0.9", "1.1", 3, 64);

    // Center point adoption is refused.
    expect(() =>
      adoptSweepPoint(draft, study, study.centerIndex, "succeeded"),
    ).toThrow(/center/iu);

    // Non-succeeded status is refused.
    expect(() => adoptSweepPoint(draft, study, 2, "cancelled")).toThrow(
      /completed/iu,
    );

    // Valid non-center adoption updates the award cleanly.
    adoptSweepPoint(draft, study, 2, "succeeded");
    expect(draft.revision.get().value.awards).toEqual(
      revision.value.awards.map((award) =>
        award.symbolId === cell.symbolId && award.count === cell.count
          ? { ...award, multiplier: "1.1" }
          : award,
      ),
    );
    expect(draft.revision.get().value.paytable).toEqual(source.paytable);

    // Stale revision adoption is refused.
    expect(() => adoptSweepPoint(draft, study, 0, "succeeded")).toThrow(
      /changed/iu,
    );

    draft.undo();
    expect(draft.revision.get()).toBe(revision);
    draft.redo();
    expect(draft.revision.get().label).toBe("Adopt swept award");
  });

  it("stops before starting another point and retains point order on cancellation", async () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const param = findParam(draft.revision.get().value, "paytable:cherry:5");
    const study = prepareSweep(
      draft.revision.get(),
      param,
      "0.9",
      "1.1",
      3,
      64,
    );
    const controller = new AbortController();
    const run = vi.fn(() => {
      controller.abort();
      return Promise.resolve();
    });
    await runSweep(study.points, controller.signal, run);
    expect(run).toHaveBeenCalledExactlyOnceWith(study.points[0], 0);
  });

  it("requires payout-only consent for the exact revision with applied round targets", () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const original = draft.revision.get();
    const revision = {
      ...original,
      value: {
        ...original.value,
        targets: {
          ...original.value.targets,
          roundTargets: [
            {
              label: "Feature visit rate",
              constraints: [
                {
                  metric: "visits",
                  relation: ">=",
                  value: { numerator: 1n, denominator: 10n },
                },
              ],
            },
          ],
        },
      },
    } as const;
    const param = findParam(revision.value, "paytable:cherry:5");
    expect(() => prepareSweep(revision, param, "0.9", "1.1", 3, 64)).toThrow(
      /payout-only/u,
    );
    expect(() =>
      prepareSweep(revision, param, "0.9", "1.1", 3, 64, original),
    ).toThrow(/payout-only/u);
    expect(
      prepareSweep(revision, param, "0.9", "1.1", 3, 64, revision).payoutOnly,
    ).toBe(true);
  });

  it("rejects a multiplier that exceeds unsigned 64-bit payout units", () => {
    const draft = createStudioDraft(source, decodeLinesDraft, "base");
    const param = findParam(draft.revision.get().value, "paytable:cherry:5");
    expect(() =>
      prepareSweep(
        draft.revision.get(),
        param,
        "0.9",
        "18446744073709.551616",
        3,
        64,
      ),
    ).toThrow(/at most 18446744073709\.551615/u);
  });
});

describe("Evaluator 8 multi-family parameter sweeps", () => {
  it("enumerates, sweeps, and adopts non-line Win Rule awards", () => {
    const draft = createStudioDraft(
      evaluator8Draft(),
      decodeLinesDraft,
      "base",
    );
    const revision = draft.revision.get();
    const param = findParam(revision.value, "win-rule:scatter-bonus:3");
    expect(param.kind).toBe("win-rule-award");
    expect(param.currentValue).toBe("2");

    const study = prepareSweep(revision, param, "1", "4", 3, 64);
    expect(study.points.map((p) => p.value)).toEqual(["1", "2", "4"]);
    expect(study.centerIndex).toBe(1);
    expect(study.points[1]?.authoring).toBe(linesAuthoringJson(revision.value));

    adoptSweepPoint(draft, study, 2, "succeeded");
    const updatedRule = draft.revision
      .get()
      .value.winRules?.rules.find((r) => r.id === "scatter-bonus");
    expect(updatedRule?.awards.find((a) => a.count === 3)?.amount).toBe(
      "4000000",
    );

    draft.undo();
    expect(draft.revision.get()).toBe(revision);
  });

  it("enumerates, sweeps, and adopts independent cell weights while enforcing positive total weight", () => {
    const independentDraft = decodeLinesDraft({
      ...orchardLines,
      source: "independent",
      symbols: orchardLines.symbols.map((s) =>
        s.id === "lemon"
          ? { ...s, weight: { ...s.weight, policy: "Locked" as const } }
          : s,
      ),
      cellWeights: orchardLines.symbols
        .filter((s) => s.enabled)
        .map((s): [string, number] => [s.id, s.id === "cherry" ? 10 : 0]),
    });
    const draft = createStudioDraft(independentDraft, decodeLinesDraft, "base");
    const revision = draft.revision.get();
    const params = sweepParameters(revision.value);

    // Locked symbol is excluded.
    expect(params.some((p) => p.key === "cell-weight:lemon")).toBe(false);

    // Cherry is the only positive-weight symbol, so min must be 1 (not 0).
    const cherryWeight = findParam(revision.value, "cell-weight:cherry");
    expect(cherryWeight.min).toBe("1");
    expect(cherryWeight.max).toBe("60");
    expect(() =>
      prepareSweep(revision, cherryWeight, "0", "20", 3, 64),
    ).toThrow(/between 1 and 60/iu);

    const study = prepareSweep(revision, cherryWeight, "5", "25", 5, 64);
    expect(study.points.map((p) => p.value)).toEqual([
      "5",
      "10",
      "15",
      "20",
      "25",
    ]);
    expect(study.centerIndex).toBe(1);

    adoptSweepPoint(draft, study, 4, "succeeded");
    expect(
      new Map(cellWeightRows(draft.revision.get().value)).get("cherry"),
    ).toBe(25);
  });

  it("regenerates cyclic per-reel stop counts accurately and enforces locked-stop and cyclic capacity limits", () => {
    const base = decodeLinesDraft({
      ...orchardLines,
      symbols: orchardLines.symbols.filter((s) =>
        ["cherry", "lemon", "star"].includes(s.id),
      ),
      strips: Array.from({ length: 5 }, () => [
        "cherry",
        "lemon",
        "cherry",
        "lemon",
        "lemon",
        "cherry",
        "star",
        "star",
        "star",
        "star",
      ]),
      awards: [{ symbolId: "cherry", count: 3, multiplier: "1" }],
      lockedStops: [
        { reel: 0, stop: 3 }, // lemon pinned
        { reel: 0, stop: 4 }, // lemon pinned
        { reel: 0, stop: 6 }, // star pinned
      ],
      reelConstraints: [
        {
          reel: 0,
          counts: [{ symbolId: "star", count: 4 }],
        },
      ],
      reelWeights: [
        {
          reel: 0,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 1, // max floor(10 / 2) = 5
              maxStack: 10,
              maxVisible: 3,
            },
            {
              symbolId: "lemon",
              weight: 10,
              minSeparation: 0,
              maxStack: 10,
              maxVisible: 3,
            },
            {
              symbolId: "star",
              weight: 10,
              minSeparation: 0,
              maxStack: 10,
              maxVisible: 3,
            },
          ],
        },
      ],
    });
    const draft = createStudioDraft(base, decodeLinesDraft, "base");
    const revision = draft.revision.get();

    // Star is count-locked on reel 0, so it must not be offered for reel 0.
    expect(
      sweepParameters(revision.value).some((p) => p.key === "reel-stop:0:star"),
    ).toBe(false);

    // On reel 0 (length 10): star locked at 4, lemon pinned at 2 -> otherMinSum = 6 => unlocked capacity for cherry is 10 - 6 = 4!
    // (Even though cherry's cyclic minSeparation=1 allows up to 5, capacity caps it at 4.)
    const cherryStops = findParam(revision.value, "reel-stop:0:cherry");
    expect(cherryStops.min).toBe("0");
    expect(cherryStops.max).toBe("4");

    // Exceeding unlocked capacity (pinned_others + targetCount > strip.length) must throw.
    expect(() => prepareSweep(revision, cherryStops, "1", "5", 5, 64)).toThrow(
      /between 0 and 4/iu,
    );

    // Valid sweep [1, 4] generates exact counts and preserves existing reelConstraints without leaking temp lock.
    const study = prepareSweep(revision, cherryStops, "1", "4", 7, 64);
    // Integer deduplication: 7 requested points across [1, 4] deduplicate to 4 distinct integer counts.
    expect(study.points.map((p) => p.value)).toEqual(["1", "2", "3", "4"]);
    expect(study.deduplicated).toBe(true);
    expect(study.centerIndex).toBe(2);
    expect(study.points[2]?.authoring).toBe(linesAuthoringJson(revision.value));

    adoptSweepPoint(draft, study, 3, "succeeded");
    const adopted = draft.revision.get().value;
    expect(countStops(adopted.strips[0]!, "cherry")).toBe(4);
    expect(countStops(adopted.strips[0]!, "star")).toBe(4);
    // Temporary count lock on cherry must be stripped after regeneration.
    expect(
      adopted.reelConstraints
        ?.find((r) => r.reel === 0)
        ?.counts.some((c) => c.symbolId === "cherry"),
    ).toBe(false);
    // Locked stop positions must be untouched.
    expect(adopted.strips[0]![3]).toBe("lemon");
    expect(adopted.strips[0]![4]).toBe("lemon");
    expect(adopted.strips[0]![6]).toBe("star");

    draft.undo();
    expect(draft.revision.get()).toBe(revision);
  });

  it("rejects cyclic stop counts exceeding minSeparation, maxStack, and maxVisible limits", () => {
    const tightCyclic = decodeLinesDraft({
      ...orchardLines,
      symbols: orchardLines.symbols.filter((s) =>
        ["cherry", "lemon"].includes(s.id),
      ),
      strips: Array.from({ length: 5 }, () => [
        "cherry",
        "lemon",
        "lemon",
        "cherry",
        "lemon",
        "lemon",
        "cherry",
        "lemon",
        "lemon",
        "lemon",
      ]),
      awards: [{ symbolId: "cherry", count: 3, multiplier: "1" }],
      reelWeights: [
        {
          reel: 0,
          rows: [
            {
              symbolId: "cherry",
              weight: 10,
              minSeparation: 2, // floor(10 / 3) = 3
              maxStack: 1, // floor(10 * 1 / 2) = 5
              maxVisible: 1, // floor(10 * 1 / 3) = 3
            },
            {
              symbolId: "lemon",
              weight: 10,
              minSeparation: 0,
              maxStack: 10,
              maxVisible: 3,
            },
          ],
        },
      ],
    });
    const draft = createStudioDraft(tightCyclic, decodeLinesDraft, "base");
    const revision = draft.revision.get();
    const cherryStops = findParam(revision.value, "reel-stop:0:cherry");
    expect(cherryStops.max).toBe("3");
    expect(() => prepareSweep(revision, cherryStops, "1", "4", 4, 64)).toThrow(
      /between 0 and 3/iu,
    );
  });

  it("enumerates, sweeps, and adopts Free Spins and Hold & Spin game-level parameters including unset fullGridBonus", () => {
    const draft = createStudioDraft(
      evaluator8Draft(),
      decodeLinesDraft,
      "base",
    );
    const revision = draft.revision.get();
    const params = sweepParameters(revision.value);

    for (const key of [
      "free-spins:entryThreshold",
      "free-spins:retriggerThreshold",
      "free-spins:initialSpins",
      "free-spins:retriggerSpins",
      "free-spins:multiplierIncrement",
      "hold-spin:initialSpins",
      "hold-spin:entryThreshold",
      "hold-spin:fullGridBonus",
    ]) {
      const p = params.find((item) => item.key === key);
      expect(p, key).toBeDefined();
      expect(p?.modeId).toBe("game");
      expect(p?.willOverrideSection).toBe(false);
    }

    // Free Spins boundary sweep from 0 to 3.
    const multParam = findParam(
      revision.value,
      "free-spins:multiplierIncrement",
    );
    const fsStudy = prepareSweep(revision, multParam, "0", "3", 5, 64);
    expect(fsStudy.points.map((p) => p.value)).toEqual(["0", "1", "2", "3"]);
    expect(fsStudy.points.map((p) => p.valueLabel)).toEqual([
      "+0×",
      "+1×",
      "+2×",
      "+3×",
    ]);
    expect(fsStudy.centerIndex).toBe(0);
    expect(fsStudy.deduplicated).toBe(true);

    // Hold & Spin fullGridBonus boundary sweep from 0 (unset) to 100.
    const bonusParam = findParam(revision.value, "hold-spin:fullGridBonus");
    expect(bonusParam.currentValue).toBe("0");
    expect(bonusParam.currentLabel).toBe("0× (off)");
    const hsStudy = prepareSweep(revision, bonusParam, "0", "100", 3, 64);
    expect(hsStudy.centerIndex).toBe(0);
    expect(hsStudy.points.map((p) => p.valueLabel)).toEqual([
      "0× (off)",
      "50×",
      "100×",
    ]);
    adoptSweepPoint(draft, hsStudy, 2, "succeeded");
    expect(draft.revision.get().value.holdSpin?.fullGridBonus).toBe(
      "100000000",
    );

    // Adopting back to 0 (unset) removes fullGridBonus cleanly.
    const revWithBonus = draft.revision.get();
    const bonusParamSet = findParam(
      revWithBonus.value,
      "hold-spin:fullGridBonus",
    );
    const clearStudy = prepareSweep(
      revWithBonus,
      bonusParamSet,
      "0",
      "100",
      3,
      64,
    );
    expect(clearStudy.centerIndex).toBe(2);
    adoptSweepPoint(draft, clearStudy, 0, "succeeded");
    expect(draft.revision.get().value.holdSpin?.fullGridBonus).toBeUndefined();
  });

  it("enumerates, sweeps, and adopts Grid Effects limit and refill weights", () => {
    const draft = createStudioDraft(
      evaluator8Draft(),
      decodeLinesDraft,
      "base",
    );
    const revision = draft.revision.get();

    const limitParam = findParam(revision.value, "grid-effects:limit");
    expect(limitParam.min).toBe("1");
    expect(limitParam.max).toBe("8");
    const limitStudy = prepareSweep(revision, limitParam, "1", "5", 5, 64);
    expect(limitStudy.points.map((p) => p.value)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(limitStudy.centerIndex).toBe(2);
    expect(() => prepareSweep(revision, limitParam, "1", "9", 5, 64)).toThrow(
      /between 1 and 8/iu,
    );

    const refillParam = findParam(revision.value, "grid-effects:refill:star");
    const refillStudy = prepareSweep(revision, refillParam, "1", "10", 3, 64);
    expect(refillStudy.centerIndex).toBe(1);
    adoptSweepPoint(draft, refillStudy, 2, "succeeded");
    expect(
      new Map(draft.revision.get().value.gridEffects?.refill).get("star"),
    ).toBe(10);
  });

  it("isolates child-mode sweeps on inherited sections without mutating Base and adopts in a single undoable step", () => {
    const draft = createStudioDraft(
      evaluator8Draft(),
      decodeLinesDraft,
      "base",
    );
    const revision = draft.revision.get();
    expect(
      resolveModeDraft(revision.value, "free-spins").inherited.gridEffects,
    ).toBe(true);

    const fsLimit = findParam(
      revision.value,
      "grid-effects:limit",
      "free-spins",
    );
    expect(fsLimit.modeId).toBe("free-spins");
    expect(fsLimit.willOverrideSection).toBe(true);

    const study = prepareSweep(revision, fsLimit, "1", "5", 3, 64);
    expect(study.centerIndex).toBe(1);
    // Center authoring matches source untouched (no spurious override created).
    expect(study.points[1]?.authoring).toBe(linesAuthoringJson(revision.value));

    // Non-center point overrides only free-spins mode's gridEffects, leaving Base limit = 3 untouched.
    const highAuthoring = JSON.parse(study.points[2]!.authoring) as {
      gridEffects: { limit: number };
      modes: { id: string; gridEffects?: { limit: number } }[];
    };
    expect(highAuthoring.gridEffects.limit).toBe(3);
    expect(
      highAuthoring.modes.find((m) => m.id === "free-spins")?.gridEffects
        ?.limit,
    ).toBe(5);

    // Adoption performs overrideSection + editModeSection in ONE atomic draft.edit() step.
    adoptSweepPoint(draft, study, 2, "succeeded");
    expect(draft.revision.get().label).toBe(
      "Free Spins: Adopt swept Grid Effects · Cascade limit",
    );
    expect(draft.revision.get().value.gridEffects?.limit).toBe(3);
    expect(
      draft.revision.get().value.modeOverrides?.["free-spins"]?.gridEffects
        ?.limit,
    ).toBe(5);

    // One single Undo reverts both the value and the newly created child-mode override.
    draft.undo();
    expect(draft.revision.get()).toBe(revision);
    expect(
      resolveModeDraft(draft.revision.get().value, "free-spins").inherited
        .gridEffects,
    ).toBe(true);

    // Redo restores the override cleanly.
    draft.redo();
    expect(
      draft.revision.get().value.modeOverrides?.["free-spins"]?.gridEffects
        ?.limit,
    ).toBe(5);
  });

  it("sanitizes control characters in symbol names so every parameter.label satisfies the provenance contract", () => {
    const encoder = new TextEncoder();
    const withControlNames = decodeLinesDraft({
      ...evaluator8Draft(),
      symbols: evaluator8Draft().symbols.map((symbol) => {
        if (symbol.id === "cherry") {
          return { ...symbol, name: "Cherry\tRed\nDeluxe" };
        }
        if (symbol.id === "lemon") {
          return { ...symbol, name: "\u0007" };
        }
        return symbol;
      }),
    });

    const params = sweepParameters(withControlNames);
    expect(params.length).toBeGreaterThan(0);
    for (const param of params) {
      expect(param.label.length).toBeGreaterThan(0);
      expect(param.label).toBe(param.label.trim());
      expect(/\p{Cc}/u.test(param.label)).toBe(false);
      expect(Array.from(param.label).length).toBeLessThanOrEqual(160);
      expect(encoder.encode(param.label).byteLength).toBeLessThanOrEqual(512);
    }

    expect(params.find((p) => p.key === "paytable:cherry:5")?.label).toBe(
      "Cherry Red Deluxe · 5 matches",
    );
    expect(params.find((p) => p.key === "reel-stop:0:cherry")?.label).toBe(
      "Reel 1 · Cherry Red Deluxe stops",
    );
    expect(
      params.find((p) => p.key === "grid-effects:refill:cherry")?.label,
    ).toBe("Grid refill · Cherry Red Deluxe weight");
    // A symbol name made solely of control characters falls back to symbol.id.
    expect(params.find((p) => p.key === "reel-stop:0:lemon")?.label).toBe(
      "Reel 1 · lemon stops",
    );
    expect(
      params.find((p) => p.key === "grid-effects:refill:lemon")?.label,
    ).toBe("Grid refill · lemon weight");

    // Independent cell-weight label sanitization as well.
    const independentWithControl = decodeLinesDraft({
      ...withControlNames,
      source: "independent",
    });
    const cellWeightParams = sweepParameters(independentWithControl);
    expect(
      cellWeightParams.find((p) => p.key === "cell-weight:cherry")?.label,
    ).toBe("Cherry Red Deluxe · cell weight");
    expect(
      cellWeightParams.find((p) => p.key === "cell-weight:lemon")?.label,
    ).toBe("lemon · cell weight");
  });
});
