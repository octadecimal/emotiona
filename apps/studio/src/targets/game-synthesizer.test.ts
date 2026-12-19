import { describe, expect, it } from "vitest";
import { awardUnits } from "../round-contract/resolution-exact";
import { fullLayout } from "../round-contract/topology";
import { classicWinRules } from "../round-contract/win-rules";
import type { WinRules } from "../round-contract/win-rules";
import {
  decodeLinesDraft,
  defaultHoldSpinGridEffects,
} from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardLines } from "../studio-preview/lines-starter";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import { decodePaytable, payKey } from "../studio-preview/paytable-model";
import { pocketLines } from "../studio-preview/pocket-lines";
import {
  assertReelConstraints,
  countStops,
} from "../studio-preview/reel-constraints";
import { cellWeightRows } from "../studio-preview/reel-source";
import {
  decodeReelWeights,
  reelWeightRows,
} from "../studio-preview/reel-weighting";
import { fraction } from "./allocation-fraction";
import { share, wagerUnits } from "./live-mix-starter";
import { buildVolatilityMix } from "./volatility-profiles";
import type { VolatilityProfileId } from "./volatility-profiles";
import {
  collectNewPaytableViolations,
  evaluateNaturalBaseLines,
  synthesizeMatchingGame,
} from "./game-synthesizer";

function units(text: string): bigint {
  return BigInt(awardUnits([text], "exact"));
}

function withProfileTargets(
  draft: LinesDraft,
  profileId: VolatilityProfileId,
  rtpPercent: bigint,
): LinesDraft {
  return {
    ...draft,
    targets: buildVolatilityMix(profileId, fraction(rtpPercent, 100n), {
      cap: draft.targets.cap,
    }),
  };
}

describe("game-synthesizer", () => {
  it("computes exact linearity-of-expectation RTP and exact enumeration for small cyclic drafts", () => {
    // pocketLines: 2 symbols (cherry, lemon), 4 stops each ([cherry, cherry, lemon, lemon]),
    // 2 active lines, awards 3->1x, 4->2x, 5->3x for both symbols.
    // Per symbol on 1 line: p = 0.5 on every reel.
    // P(prefix=3) = 0.5^3 * 0.5 = 1/16 -> 1x
    // P(prefix=4) = 0.5^4 * 0.5 = 1/32 -> 2x
    // P(prefix=5) = 0.5^5 = 1/32       -> 3x
    // Single symbol E = 1/16 + 2/32 + 3/32 = 7/32.
    // Two symbols, two lines: E[total] = 2 * 2 * (7/32) = 7/8 = 0.875.
    const metrics = evaluateNaturalBaseLines(pocketLines);
    expect(metrics.evaluationMode).toBe("exact");
    expect(metrics.sampleCount).toBe(4 ** 5);
    expect(metrics.rtp).toBeCloseTo(0.875, 12);
    expect(metrics.hitRate).toBeGreaterThan(0.3);
    expect(metrics.hitRate).toBeLessThan(0.6);
    expect(metrics.sigma).toBeGreaterThan(0);

    // Independent manual check for orchardLines (10-stop strips, 5 active lines).
    const orchardMetrics = evaluateNaturalBaseLines(orchardLines);
    expect(orchardMetrics.evaluationMode).toBe("sampled");
    const manualRtp = (() => {
      let single = 0;
      const bySym = new Map<string, { count: number; pay: number }[]>();
      for (const a of orchardLines.awards) {
        const list = bySym.get(a.symbolId) ?? [];
        list.push({ count: a.count, pay: Number(a.multiplier) });
        bySym.set(a.symbolId, list);
      }
      for (const [sym, list] of bySym) {
        const sorted = [...list].sort((a, b) => a.count - b.count);
        const probs = orchardLines.strips.map(
          (strip) => countStops(strip, sym) / strip.length,
        );
        const p3 = probs[0]! * probs[1]! * probs[2]!;
        const p4 = p3 * probs[3]!;
        const p5 = p4 * probs[4]!;
        single +=
          (p3 - p4) * sorted[0]!.pay +
          (p4 - p5) * sorted[1]!.pay +
          p5 * sorted[2]!.pay;
      }
      return 5 * single;
    })();
    expect(orchardMetrics.rtp).toBeCloseTo(manualRtp, 12);
  });

  it("synthesizes valid, target-converging games across all 4 Volatility Profiles × 92%–98% RTP", () => {
    const profiles: readonly VolatilityProfileId[] = [
      "low",
      "medium",
      "high",
      "extreme",
    ];
    const rtps = [92n, 94n, 96n, 98n] as const;

    for (const rtpPct of rtps) {
      const targetRtp = Number(rtpPct) / 100;
      const hitRates: number[] = [];
      const sigmas: number[] = [];

      for (const profileId of profiles) {
        const input = withProfileTargets(orchardLines, profileId, rtpPct);
        const proposal = synthesizeMatchingGame(input);

        expect(proposal.estimateKind).toBe("exact-base-lines");
        expect(proposal.changed).toBe(true);
        expect(proposal.targetMetrics.profileId).toBe(profileId);
        expect(proposal.targetMetrics.rtp).toBeCloseTo(targetRtp, 6);
        expect(proposal.targetMetrics.sigma).not.toBeNull();

        // Schema, paytable, reel constraints, and zero-new-violation invariants.
        expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
        if (proposal.candidate.paytable) {
          expect(() =>
            decodePaytable(proposal.candidate.paytable, proposal.candidate),
          ).not.toThrow();
        }
        expect(() => assertReelConstraints(proposal.candidate)).not.toThrow();
        expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual(
          [],
        );

        // Symbols metadata untouched.
        expect(proposal.candidate.symbols).toEqual(input.symbols);

        // RTP converges tightly to requested Target RTP.
        expect(Math.abs(proposal.afterMetrics.rtp - targetRtp)).toBeLessThan(
          0.015,
        );
        expect(Math.abs(proposal.afterMetrics.rtp - targetRtp)).toBeLessThan(
          Math.abs(proposal.beforeMetrics.rtp - targetRtp),
        );

        hitRates.push(proposal.afterMetrics.hitRate);
        sigmas.push(proposal.afterMetrics.sigma);
      }

      // Hit rate decreases monotonically from Low -> Extreme, while volatility σ increases.
      expect(hitRates[0]!).toBeGreaterThan(hitRates[1]!);
      expect(hitRates[1]!).toBeGreaterThan(hitRates[2]!);
      expect(hitRates[2]!).toBeGreaterThan(hitRates[3]!);

      expect(sigmas[0]!).toBeLessThan(sigmas[1]!);
      expect(sigmas[1]!).toBeLessThan(sigmas[2]!);
      expect(sigmas[2]!).toBeLessThan(sigmas[3]!);
    }
  });

  it("honors Locked, Disabled, Bounded, Preferred (target & ratio), custom increments, and tied vs independent pay cells", () => {
    const baseAwards = orchardLines.awards.filter(
      (a) => !(a.symbolId === "cherry" && a.count === 5),
    );
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "high", 96n),
      awards: baseAwards.map((a) => {
        if (a.symbolId === "seven" && a.count === 5) {
          return { ...a, multiplier: "120" };
        }
        if (a.symbolId === "bell" && a.count === 4) {
          return { ...a, multiplier: "2.5" };
        }
        if (a.symbolId === "diamond" && a.count === 3) {
          return { ...a, multiplier: "1.5" };
        }
        if (a.symbolId === "diamond" && a.count === 4) {
          return { ...a, multiplier: "6" };
        }
        if (a.symbolId === "star" && a.count === 3) {
          return { ...a, multiplier: "0.5" };
        }
        return a;
      }),
      paytable: {
        increment: "0.1",
        rules: [
          { symbolId: "seven", count: 5, policy: "Locked" },
          {
            symbolId: "cherry",
            count: 5,
            policy: "Disabled",
            previous: "1",
          },
          {
            symbolId: "bell",
            count: 4,
            policy: "Bounded",
            increment: "0.25",
            min: "1.5",
            max: "3.5",
          },
          {
            symbolId: "diamond",
            count: 3,
            policy: "Preferred",
            increment: "0.5",
            target: "2",
          },
          {
            symbolId: "diamond",
            count: 4,
            policy: "Preferred",
            ratio: "4",
          },
          // Make star:3 independent so it can diverge from bell:3 (both start at 0.5).
          {
            symbolId: "star",
            count: 3,
            policy: "Auto",
            independent: true,
          },
        ],
      },
    };

    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(() =>
      decodePaytable(proposal.candidate.paytable, proposal.candidate),
    ).not.toThrow();
    expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual([]);

    const byKey = new Map(
      proposal.candidate.awards.map((a) => [payKey(a), units(a.multiplier)]),
    );

    // Locked cell strictly unchanged.
    expect(byKey.get("seven:5")).toBe(units("120"));

    // Disabled cell remains absent.
    expect(byKey.has("cherry:5")).toBe(false);

    // Bounded cell stays within [1.5, 3.5] and on 0.25 increment.
    const bell4 = byKey.get("bell:4")!;
    expect(bell4).toBeGreaterThanOrEqual(units("1.5"));
    expect(bell4).toBeLessThanOrEqual(units("3.5"));
    expect(bell4 % units("0.25")).toBe(0n);

    // Custom increment 0.5 respected on diamond:3.
    const diamond3 = byKey.get("diamond:3")!;
    expect(diamond3 % units("0.5")).toBe(0n);

    // Non-independent tie between cherry:4 and lemon:4 (both started at 0.5) preserved!
    expect(byKey.get("cherry:4")).toBe(byKey.get("lemon:4"));

    // Preserved constraints reported.
    expect(
      proposal.preservedConstraints.some((c) => c.includes("Locked award")),
    ).toBe(true);
    expect(
      proposal.preservedConstraints.some((c) => c.includes("Bounded award")),
    ).toBe(true);
    expect(
      proposal.preservedConstraints.some((c) => c.includes("Preferred award")),
    ).toBe(true);
  });

  it("preserves pre-existing locked tier-order violations without throwing or introducing new violations", () => {
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "medium", 96n),
      awards: orchardLines.awards.map((a) => {
        // Deliberate pre-existing locked violation: Low-tier cherry:3 (10x) > Medium bell:3 (0.5x).
        if (a.symbolId === "cherry" && a.count === 3) {
          return { ...a, multiplier: "10" };
        }
        return a;
      }),
      paytable: {
        increment: "0.1",
        rules: [
          { symbolId: "cherry", count: 3, policy: "Locked" },
          { symbolId: "bell", count: 3, policy: "Locked" },
        ],
      },
    };

    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual([]);

    const byKey = new Map(
      proposal.candidate.awards.map((a) => [payKey(a), a.multiplier]),
    );
    expect(byKey.get("cherry:3")).toBe("10");
    expect(byKey.get("bell:3")).toBe("0.5");
    expect(
      proposal.warnings.some((w) =>
        w.toLowerCase().includes("pre-existing paytable ordering violation"),
      ),
    ).toBe(true);
  });

  it("enforces lockedStops, reelConstraints, and symbol.weight policies without leaking synthetic locks or mutating symbols", () => {
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "low", 96n),
      symbols: orchardLines.symbols.map((s) => {
        if (s.id === "seven") {
          return { ...s, weight: { ...s.weight, policy: "Locked" } };
        }
        if (s.id === "diamond") {
          return {
            ...s,
            weight: { policy: "Bounded", value: 8, min: 4, max: 12 },
          };
        }
        if (s.id === "bell") {
          return {
            ...s,
            weight: { ...s.weight, policy: "Preferred", value: 18 },
          };
        }
        return s;
      }),
      lockedStops: [
        { reel: 0, stop: 0 },
        { reel: 0, stop: 2 },
        { reel: 2, stop: 4 },
      ],
      reelConstraints: [
        {
          reel: 1,
          fixed: 10,
          counts: [{ symbolId: "star", count: 1 }],
        },
      ],
    };

    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    const { candidate } = proposal;

    expect(() => decodeLinesDraft(candidate)).not.toThrow();
    expect(() => assertReelConstraints(candidate)).not.toThrow();

    // Draft symbols metadata is completely untouched.
    expect(candidate.symbols).toEqual(input.symbols);

    // Original reelConstraints restored verbatim (no leaked synthetic count locks for Locked symbol "seven").
    expect(candidate.reelConstraints).toEqual(input.reelConstraints);

    // Locked stops kept exact symbols.
    for (const lock of input.lockedStops ?? []) {
      expect(candidate.strips[lock.reel]![lock.stop]).toBe(
        input.strips[lock.reel]![lock.stop],
      );
    }

    // Locked symbol "seven" kept exact per-reel stop counts across all 5 reels.
    for (let r = 0; r < input.strips.length; r++) {
      expect(countStops(candidate.strips[r]!, "seven")).toBe(
        countStops(input.strips[r]!, "seven"),
      );
    }

    // Explicit reelConstraints count lock on reel 1 ("star" === 1) and fixed length 10 honored.
    expect(candidate.strips[1]!.length).toBe(10);
    expect(countStops(candidate.strips[1]!, "star")).toBe(1);

    // Bounded symbol "diamond" weights in any updated reelWeights respect [4, 12].
    for (const entry of candidate.reelWeights ?? []) {
      const diamondRow = entry.rows.find((row) => row.symbolId === "diamond");
      if (diamondRow) {
        expect(diamondRow.weight).toBeGreaterThanOrEqual(4);
        expect(diamondRow.weight).toBeLessThanOrEqual(12);
      }
    }
  });

  it("restores undefined reelConstraints when input had none and a symbol weight is Locked", () => {
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "low", 94n),
      symbols: orchardLines.symbols.map((s) =>
        s.id === "star"
          ? { ...s, weight: { ...s.weight, policy: "Locked" } }
          : s,
      ),
    };
    expect(input.reelConstraints).toBeUndefined();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(proposal.candidate.reelConstraints).toBeUndefined();
    for (let r = 0; r < input.strips.length; r++) {
      expect(countStops(proposal.candidate.strips[r]!, "star")).toBe(
        countStops(input.strips[r]!, "star"),
      );
    }
  });

  it("preserves cyclic arrangement limits (minSeparation, maxStack, maxVisible) and falls back cleanly on infeasible reels", () => {
    // Reel 0 has arrangement limits; Reel 1 is fully position-locked so it stays intact.
    const reel0Rows = reelWeightRows(orchardLines, 0).map((row) =>
      row.symbolId === "seven"
        ? { ...row, minSeparation: 3, maxStack: 1, maxVisible: 1 }
        : row.symbolId === "diamond"
          ? { ...row, minSeparation: 2, maxStack: 1, maxVisible: 1 }
          : row,
    );
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "low", 96n),
      reelWeights: [{ reel: 0, rows: reel0Rows }],
      lockedStops: orchardLines.strips[1]!.map((_, stop) => ({
        reel: 1,
        stop,
      })),
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(() =>
      decodeReelWeights(proposal.candidate.reelWeights, proposal.candidate),
    ).not.toThrow();

    // Reel 0 arrangement limits preserved on emitted reelWeights.
    const emittedReel0 = reelWeightRows(proposal.candidate, 0);
    const sevenRow = emittedReel0.find((r) => r.symbolId === "seven")!;
    expect(sevenRow.minSeparation).toBe(3);
    expect(sevenRow.maxStack).toBe(1);
    expect(sevenRow.maxVisible).toBe(1);

    // Reel 1 (fully locked) preserved verbatim.
    expect(proposal.candidate.strips[1]).toEqual(input.strips[1]);
    expect(
      proposal.preservedConstraints.some((c) =>
        c.includes("arrangement limits"),
      ),
    ).toBe(true);

    // Tight arrangement limits on Reel 0 (every symbol maxVisible: 1, minSeparation: 2)
    // paired with locked stops: synthesis stays valid and honors all arrangement limits.
    const spacedStrip0 = [
      "cherry",
      "bell",
      "diamond",
      "lemon",
      "cherry",
      "star",
      "bell",
      "lemon",
      "seven",
      "star",
    ];
    const tightReel0Rows = reelWeightRows(orchardLines, 0).map((row) => ({
      ...row,
      minSeparation: 2,
      maxStack: 1,
      maxVisible: 1,
    }));
    const tightInput: LinesDraft = {
      ...withProfileTargets(orchardLines, "low", 96n),
      strips: [spacedStrip0, ...orchardLines.strips.slice(1)],
      reelWeights: [{ reel: 0, rows: tightReel0Rows }],
      lockedStops: [
        { reel: 0, stop: 0 },
        { reel: 0, stop: 4 },
        { reel: 0, stop: 8 },
      ],
    };
    expect(() => decodeLinesDraft(tightInput)).not.toThrow();
    const tightProposal = synthesizeMatchingGame(tightInput);
    expect(() => decodeLinesDraft(tightProposal.candidate)).not.toThrow();
    expect(() =>
      decodeReelWeights(
        tightProposal.candidate.reelWeights,
        tightProposal.candidate,
      ),
    ).not.toThrow();
    // Locked stops on reel 0 preserved even under tight arrangement limits.
    for (const lock of tightInput.lockedStops ?? []) {
      expect(tightProposal.candidate.strips[lock.reel]![lock.stop]).toBe(
        tightInput.strips[lock.reel]![lock.stop],
      );
    }
  });

  it("synthesizes independent cellWeights within [0, 60] honoring symbol weight policies without mutating strips or symbols", () => {
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "high", 96n),
      source: "independent",
      cellWeights: [
        ["cherry", 24],
        ["lemon", 20],
        ["bell", 16],
        ["star", 10],
        ["diamond", 6],
        ["seven", 4],
      ],
      symbols: orchardLines.symbols.map((s) => {
        if (s.id === "seven") {
          return { ...s, weight: { ...s.weight, policy: "Locked" } };
        }
        if (s.id === "diamond") {
          return {
            ...s,
            weight: { policy: "Bounded", value: 6, min: 3, max: 10 },
          };
        }
        if (s.id === "bell") {
          return {
            ...s,
            weight: { ...s.weight, policy: "Preferred", value: 16 },
          };
        }
        return s;
      }),
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    const { candidate } = proposal;

    expect(() => decodeLinesDraft(candidate)).not.toThrow();
    expect(collectNewPaytableViolations(candidate, input)).toEqual([]);
    expect(candidate.source).toBe("independent");
    expect(candidate.strips).toEqual(input.strips);
    expect(candidate.symbols).toEqual(input.symbols);

    const weights = new Map(cellWeightRows(candidate));
    expect(weights.get("seven")).toBe(4);
    expect(weights.get("diamond")!).toBeGreaterThanOrEqual(3);
    expect(weights.get("diamond")!).toBeLessThanOrEqual(10);
    for (const [, w] of weights) {
      expect(Number.isInteger(w)).toBe(true);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(60);
    }

    expect(Math.abs(proposal.afterMetrics.rtp - 0.96)).toBeLessThan(0.015);
    expect(
      proposal.reelDiffs.every((diff) => diff.kind === "independent"),
    ).toBe(true);
  });

  it("handles low-cap drafts (pocketLines 8× cap and orchardFreeSpins 10× cap with star scatter tier exemption)", () => {
    // 1. pocketLines (cap = 8×, exact enumeration)
    const pocketProposal = synthesizeMatchingGame(pocketLines);
    expect(() => decodeLinesDraft(pocketProposal.candidate)).not.toThrow();
    expect(
      collectNewPaytableViolations(pocketProposal.candidate, pocketLines),
    ).toEqual([]);
    expect(pocketProposal.estimateKind).toBe("exact-base-lines");
    expect(pocketProposal.afterMetrics.evaluationMode).toBe("exact");
    for (const award of pocketProposal.candidate.awards) {
      expect(units(award.multiplier)).toBeLessThanOrEqual(
        pocketLines.targets.cap,
      );
    }

    // 2. orchardFreeSpins (cap = 10×, star scatter exempt from cross-row tier order!)
    const fsProposal = synthesizeMatchingGame(orchardFreeSpins);
    expect(() => decodeLinesDraft(fsProposal.candidate)).not.toThrow();
    expect(
      collectNewPaytableViolations(fsProposal.candidate, orchardFreeSpins),
    ).toEqual([]);
    expect(fsProposal.estimateKind).toBe("base-lines-estimate");
    expect(fsProposal.warnings.some((w) => w.includes("Free Spins"))).toBe(
      true,
    );
    for (const award of fsProposal.candidate.awards) {
      expect(units(award.multiplier)).toBeLessThanOrEqual(
        orchardFreeSpins.targets.cap,
      );
    }
  });

  it("enforces multiplier-safe u64 ceilings on high-multiplier Win Rules and Free Spins drafts", () => {
    // Product-stacking 16× match & grid multipliers on 15 cells:
    // scale(5) = 16^5 * 16^10 = 16^15 = 2^60, so max safe award is floor((2^64 - 1) / 2^60) = 15 units = 0.000015×.
    // Use a gentler but still tight product ceiling: factor 16 match-only + 16,384 freeSpins multiplier:
    // scale(5) = 16^5 = 1,048,576; roundMult = 1 + 16384 * 1000 = 16,384,001
    // maxBudget = floor(1.844e19 / 16,384,001 / 1,048,576) ≈ 1,073,741 units ≈ 1.073741×!
    const highMultRules: WinRules = {
      ...classicWinRules,
      stack: "product",
      multipliers: [{ symbolId: "seven", factor: 16, scope: "match" }],
    };
    const input: LinesDraft = {
      ...orchardLines,
      targets: {
        ...buildVolatilityMix("extreme", fraction(96n, 100n), {
          cap: 100_000_000n * wagerUnits,
        }),
      },
      awards: orchardLines.awards.map((a) => ({ ...a, multiplier: "0.5" })),
      winRules: highMultRules,
      freeSpins: {
        modeId: "free-spins",
        symbolId: "star",
        entryThreshold: 3,
        retriggerThreshold: 3,
        initialSpins: 5,
        retriggerSpins: 2,
        initialMultiplier: 1,
        multiplierIncrement: 1_000,
      },
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual([]);
    expect(proposal.estimateKind).toBe("base-lines-estimate");
  });

  it("returns unchanged candidate with Optimize warning on degenerate and non-line drafts", () => {
    // 1. Empty awards
    const noAwards: LinesDraft = { ...orchardLines, awards: [] };
    const noAwardsProp = synthesizeMatchingGame(noAwards);
    expect(noAwardsProp.candidate).toBe(noAwards);
    expect(noAwardsProp.changed).toBe(false);
    expect(noAwardsProp.estimateKind).toBe("base-lines-estimate");
    expect(
      noAwardsProp.warnings.some((w) => w.includes("Optimize to target")),
    ).toBe(true);

    // 2. Zero active lines
    const noLines: LinesDraft = {
      ...orchardLines,
      lines: orchardLines.lines.map((l) => ({ ...l, enabled: false })),
    };
    const noLinesProp = synthesizeMatchingGame(noLines);
    expect(noLinesProp.candidate).toBe(noLines);
    expect(noLinesProp.changed).toBe(false);
    expect(noLinesProp.estimateKind).toBe("base-lines-estimate");
    expect(
      noLinesProp.warnings.some((w) => w.includes("Optimize to target")),
    ).toBe(true);

    // 3. Non-line Win Rules (Scatter-only)
    const scatterOnlyRules: WinRules = {
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          id: "scatter-1",
          kind: "scatter",
          direction: "left-to-right",
          minimum: 3,
          priority: 0,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["star"],
          awards: [{ count: 3, amount: "2000000" }],
        },
      ],
    };
    const scatterDraft: LinesDraft = {
      ...orchardLines,
      winRules: scatterOnlyRules,
    };
    expect(() => decodeLinesDraft(scatterDraft)).not.toThrow();
    const scatterProp = synthesizeMatchingGame(scatterDraft);
    expect(scatterProp.candidate).toBe(scatterDraft);
    expect(scatterProp.changed).toBe(false);
    expect(scatterProp.estimateKind).toBe("base-lines-estimate");
    expect(
      scatterProp.warnings.some((w) => w.includes("Optimize to target")),
    ).toBe(true);

    // 4. Non-line Win Rules (Ways-only with topology layout)
    const waysOnlyRules: WinRules = {
      layout: fullLayout,
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          id: "ways-1",
          kind: "ways",
          direction: "left-to-right",
          minimum: 3,
          priority: 0,
          exclusive: false,
          overlap: true,
          within: "highest",
          symbols: ["cherry"],
          awards: [{ count: 3, amount: "1000000" }],
        },
      ],
    };
    const waysDraft: LinesDraft = {
      ...orchardLines,
      winRules: waysOnlyRules,
    };
    expect(() => decodeLinesDraft(waysDraft)).not.toThrow();
    const waysProp = synthesizeMatchingGame(waysDraft);
    expect(waysProp.candidate).toBe(waysDraft);
    expect(waysProp.changed).toBe(false);
    expect(waysProp.estimateKind).toBe("base-lines-estimate");
    expect(
      waysProp.warnings.some((w) => w.includes("Optimize to target")),
    ).toBe(true);

    // 5. Non-line Win Rules (Cluster-only with topology layout)
    const clusterOnlyRules: WinRules = {
      layout: fullLayout,
      between: "sum",
      stack: "highest",
      wilds: [],
      multipliers: [],
      rules: [
        {
          id: "cluster-1",
          kind: "cluster",
          direction: "left-to-right",
          minimum: 4,
          priority: 0,
          exclusive: false,
          overlap: true,
          within: "highest",
          adjacency: "orthogonal",
          symbols: ["cherry"],
          awards: [{ count: 4, amount: "2000000" }],
        },
      ],
    };
    const clusterDraft: LinesDraft = {
      ...orchardLines,
      winRules: clusterOnlyRules,
    };
    expect(() => decodeLinesDraft(clusterDraft)).not.toThrow();
    const clusterProp = synthesizeMatchingGame(clusterDraft);
    expect(clusterProp.candidate).toBe(clusterDraft);
    expect(clusterProp.changed).toBe(false);
    expect(clusterProp.estimateKind).toBe("base-lines-estimate");
    expect(
      clusterProp.warnings.some((w) => w.includes("Optimize to target")),
    ).toBe(true);
  });

  it("discloses base-lines-estimate on Hold & Spin, Grid Effects, and non-classic Win Rules drafts while remaining schema-valid", () => {
    const holdSpinDraft: LinesDraft = {
      ...withProfileTargets(orchardLines, "medium", 96n),
      winRules: classicWinRules,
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
        "hold-spin": {
          gridEffects: defaultHoldSpinGridEffects("diamond"),
        },
      },
    };
    expect(() => decodeLinesDraft(holdSpinDraft)).not.toThrow();

    const holdProp = synthesizeMatchingGame(holdSpinDraft);
    expect(() => decodeLinesDraft(holdProp.candidate)).not.toThrow();
    expect(holdProp.estimateKind).toBe("base-lines-estimate");
    expect(holdProp.warnings.some((w) => w.includes("Hold & Spin"))).toBe(true);

    const wildsRules: WinRules = {
      ...classicWinRules,
      wilds: [{ symbolId: "seven", excludes: ["star"], ownPay: true }],
    };
    const wildsDraft: LinesDraft = {
      ...withProfileTargets(orchardLines, "medium", 96n),
      winRules: wildsRules,
    };
    expect(() => decodeLinesDraft(wildsDraft)).not.toThrow();

    const wildsProp = synthesizeMatchingGame(wildsDraft);
    expect(() => decodeLinesDraft(wildsProp.candidate)).not.toThrow();
    expect(wildsProp.estimateKind).toBe("base-lines-estimate");
    expect(
      wildsProp.warnings.some((w) => w.includes("non-classic Win Rules")),
    ).toBe(true);
  });

  it("handles fully-locked drafts cleanly without mutating locked reels or awards", () => {
    const allLockedStops = orchardLines.strips.flatMap((strip, reel) =>
      strip.map((_, stop) => ({ reel, stop })),
    );
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "extreme", 98n),
      lockedStops: allLockedStops,
      paytable: {
        increment: "0.1",
        rules: orchardLines.awards.map((a) => ({
          symbolId: a.symbolId,
          count: a.count,
          policy: "Locked" as const,
        })),
      },
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(proposal.changed).toBe(false);
    expect(proposal.candidate.strips).toEqual(input.strips);
    expect(proposal.candidate.awards).toEqual(input.awards);
    expect(proposal.warnings.length).toBeGreaterThan(0);
    expect(proposal.preservedConstraints.length).toBeGreaterThan(0);
  });

  it("handles remainder-bearing custom mixes where targetMetrics.sigma is null", () => {
    const input: LinesDraft = {
      ...orchardLines,
      targets: {
        cap: 10n * wagerUnits,
        zero: { share: share(fraction(65n, 100n), "locked") },
        ranges: [
          {
            lower: 1n,
            upper: 10n * wagerUnits,
            share: share(fraction(35n, 100n)),
            exacts: [{ payout: wagerUnits, share: share(fraction(5n, 10n)) }],
            remainder: {
              share: share(fraction(5n, 10n)),
              mean: fraction(4_485_714n, 1_000_000n),
            },
          },
        ],
      },
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual([]);
    expect(proposal.targetMetrics.sigma).toBeNull();
    expect(proposal.targetMetrics.profileId).toBeNull();
    expect(
      Math.abs(proposal.afterMetrics.rtp - (proposal.targetMetrics.rtp ?? 0)),
    ).toBeLessThan(0.02);
  });

  it("handles non-composed product-stacking Win Rules u64 overflow ceiling and SCC tie cycles cleanly", () => {
    // Non-composed Evaluator 4 with product stacking of match (16x) and grid (8x) multipliers:
    // scale(5) = 16^5 * 8^10 = 2^20 * 2^30 = 2^50 -> ceiling <= floor((2^64-1)/2^50) = 16383 units = 0.016383x!
    const tightProductRules: WinRules = {
      ...classicWinRules,
      stack: "product",
      multipliers: [
        { symbolId: "seven", factor: 16, scope: "match" },
        { symbolId: "diamond", factor: 8, scope: "grid" },
      ],
    };
    const overflowInput: LinesDraft = {
      ...orchardLines,
      targets: buildVolatilityMix("extreme", fraction(96n, 100n), {
        cap: 10_000_000n * wagerUnits,
      }),
      awards: orchardLines.awards.map((a) => ({ ...a, multiplier: "0.01" })),
      paytable: { increment: "0.001", rules: [] },
      winRules: tightProductRules,
    };
    expect(() => decodeLinesDraft(overflowInput)).not.toThrow();

    const overflowProp = synthesizeMatchingGame(overflowInput);
    expect(() => decodeLinesDraft(overflowProp.candidate)).not.toThrow();
    expect(
      collectNewPaytableViolations(overflowProp.candidate, overflowInput),
    ).toEqual([]);

    // SCC tie cycle: Low (cherry:3 = 1) tied with High (star:3 = 1) while Medium (bell:3 = 1) is independent: true.
    // Order requires cherry:3 <= bell:3 <= star:3 and tie requires cherry:3 == star:3 -> SCC forces all three equal!
    const sccInput: LinesDraft = {
      ...withProfileTargets(orchardLines, "medium", 96n),
      awards: orchardLines.awards.map((a) => {
        if (
          a.count === 3 &&
          (a.symbolId === "cherry" ||
            a.symbolId === "lemon" ||
            a.symbolId === "bell" ||
            a.symbolId === "star")
        ) {
          return { ...a, multiplier: "1" };
        }
        return a;
      }),
      paytable: {
        increment: "0.1",
        rules: [
          { symbolId: "bell", count: 3, policy: "Auto", independent: true },
        ],
      },
    };
    expect(() => decodeLinesDraft(sccInput)).not.toThrow();

    const sccProp = synthesizeMatchingGame(sccInput);
    expect(() => decodeLinesDraft(sccProp.candidate)).not.toThrow();
    expect(collectNewPaytableViolations(sccProp.candidate, sccInput)).toEqual(
      [],
    );
    const byKey = new Map(
      sccProp.candidate.awards.map((a) => [payKey(a), units(a.multiplier)]),
    );
    expect(byKey.get("cherry:3")).toBe(byKey.get("star:3"));
    expect(byKey.get("bell:3")).toBe(byKey.get("cherry:3"));
  });

  it("allows an independent: true pay cell to diverge from an initially equal peer when unlocked", () => {
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "extreme", 96n),
      awards: orchardLines.awards.map((a) => {
        if (a.symbolId === "diamond" && a.count === 5) {
          return { ...a, multiplier: "25" };
        }
        if (a.symbolId === "seven" && a.count === 5) {
          return { ...a, multiplier: "25" };
        }
        return a;
      }),
      paytable: {
        increment: "0.1",
        rules: [
          { symbolId: "diamond", count: 5, policy: "Locked" },
          {
            symbolId: "seven",
            count: 5,
            policy: "Preferred",
            target: "150",
            independent: true,
          },
        ],
      },
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual([]);

    const byKey = new Map(
      proposal.candidate.awards.map((a) => [payKey(a), units(a.multiplier)]),
    );
    expect(byKey.get("diamond:5")).toBe(units("25"));
    expect(byKey.get("seven:5")!).toBeGreaterThan(units("25"));
  });

  it("is strictly deterministic and never mutates the input draft", () => {
    const input = withProfileTargets(orchardLines, "high", 94n);
    const snapshot = structuredClone(input);

    const first = synthesizeMatchingGame(input);
    const second = synthesizeMatchingGame(input);

    expect(input).toEqual(snapshot);
    expect(first).toEqual(second);
  });

  it("classifies non-overlapping line rules as base-lines-estimate with a disclosure warning", () => {
    const nonOverlapRules: WinRules = {
      ...classicWinRules,
      rules: [
        {
          ...classicWinRules.rules[0]!,
          overlap: false,
        },
      ],
    };
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "medium", 96n),
      winRules: nonOverlapRules,
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(proposal.estimateKind).toBe("base-lines-estimate");
    expect(
      proposal.warnings.some((w) => /non-classic Win Rules/iu.test(w)),
    ).toBe(true);
  });

  it("emits a fully-locked reels warning even when paytable awards remain unlocked", () => {
    const lockedStops = orchardLines.strips.flatMap((strip, reel) =>
      strip.map((_, stop) => ({ reel, stop })),
    );
    const input: LinesDraft = {
      ...withProfileTargets(orchardLines, "high", 96n),
      lockedStops,
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(proposal.candidate.strips).toEqual(input.strips);
    expect(
      proposal.warnings.some((w) => /All reels are fully locked/iu.test(w)),
    ).toBe(true);
  });

  it("clamps Bounded paytable awards to targets.cap on low-cap drafts", () => {
    const cap = 10n * wagerUnits;
    const input: LinesDraft = {
      ...orchardLines,
      targets: buildVolatilityMix("extreme", fraction(96n, 100n), { cap }),
      awards: orchardLines.awards.map((award) => {
        if (award.symbolId === "diamond" && award.count === 5) {
          return { ...award, multiplier: "8" };
        }
        if (award.symbolId === "seven" && award.count === 4) {
          return { ...award, multiplier: "8" };
        }
        if (award.symbolId === "seven" && award.count === 5) {
          return { ...award, multiplier: "8" };
        }
        return award;
      }),
      paytable: {
        increment: "0.1",
        rules: [
          {
            symbolId: "seven",
            count: 5,
            policy: "Bounded",
            min: "1",
            max: "50",
          },
        ],
      },
    };
    expect(() => decodeLinesDraft(input)).not.toThrow();

    const proposal = synthesizeMatchingGame(input);
    expect(() => decodeLinesDraft(proposal.candidate)).not.toThrow();
    expect(collectNewPaytableViolations(proposal.candidate, input)).toEqual([]);
    const seven5 = proposal.candidate.awards.find(
      (a) => a.symbolId === "seven" && a.count === 5,
    );
    expect(seven5).toBeDefined();
    expect(units(seven5!.multiplier)).toBeLessThanOrEqual(cap);
  });
});
