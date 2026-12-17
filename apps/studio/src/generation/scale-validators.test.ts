import { describe, expect, it } from "vitest";
import {
  readDiversityComparison,
  readDiversityFits,
  verifyFittedMix,
} from "./diversity";
import { readWeightPins, verifyPatternMix, weightPatterns } from "./weights";

const hashA = "a".repeat(64);
const hashB = "b".repeat(64);

describe("500k/10k generation downstream validators", () => {
  it("accepts pattern weights, pins, and 9-digit denominators up to 10,000 outcomes and ordinal 499,999", () => {
    const outcomes = Array.from({ length: 10_000 }, (_, index) => ({
      ordinal: index === 9999 ? 499_999 : index,
      patternHash: hashA,
      gridHash: hashB,
      experienceHash: hashB,
    }));
    const patterns = weightPatterns(outcomes);
    expect(patterns).toHaveLength(1);
    expect(patterns[0]).toMatchObject({ seeds: 10_000, example: 0 });

    const pins = readWeightPins({
      "2000000": { [hashA]: 10_000 },
    });
    expect(pins?.["2000000"]?.[hashA]).toBe(10_000);

    // 10_000 * 10_000 = 100_000_000 (9 digits)
    const verified = verifyPatternMix(
      {
        conditionalShare: null,
        patternSharePerSeed: {
          [hashA]: { numerator: "1", denominator: "10000" },
        },
      },
      outcomes,
      pins?.["2000000"] ?? {},
    );
    expect(verified).toHaveLength(1);
  });

  it("accepts 10,000-entry diversity fits and comparisons with ordinals up to 499,999", () => {
    const units: Record<string, number> = {};
    const outcomes = [];
    const seedShares: Record<
      string,
      { numerator: string; denominator: string }
    > = {};
    for (let i = 0; i < 10_000; i++) {
      const ordinal = i === 9999 ? 499_999 : i;
      const key = String(ordinal);
      units[key] = 100;
      outcomes.push({
        ordinal,
        patternHash: hashA,
        gridHash: hashB,
        experienceHash: hashB,
      });
      seedShares[key] = { numerator: "1", denominator: "10000" };
    }
    const fits = readDiversityFits({
      "2000000": {
        preferences: {
          priorities: { patterns: 1 },
          experienceMinima: {},
        },
        units,
      },
    });
    const fit = fits?.["2000000"];
    expect(fit).toBeDefined();
    expect(Object.keys(fit!.units)).toHaveLength(10_000);
    const verifiedFit = verifyFittedMix(
      { conditionalShare: null, seedShares },
      outcomes,
      {},
      fit!,
    );
    expect(verifiedFit.patterns).toHaveLength(1);

    const comparison = readDiversityComparison({
      attempted: 1024,
      completed: 1024,
      unallocatable: 0,
      evaluatorUnclassified: 0,
      ledgerTruncated: 0,
      retainedTruncated: 10_000,
      minimumMatches: 32,
      matching: 32,
      fitBlock: "retained-replay-limit",
      fitDiagnostics: null,
      rows: [],
      experiences: [
        {
          id: hashB,
          example: 499_999,
          seeds: 10_000,
        },
      ],
      repetition: {
        observedPpm: 100,
        currentPpm: 100,
        fittedPpm: null,
      },
    });
    expect(comparison.experiences[0]).toMatchObject({
      example: 499_999,
      seeds: 10_000,
    });
  });
});
