import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { linesAuthoringJson } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import { orchardQuick } from "../model/lines-starter";
import { pocketLines } from "../model/pocket-lines";
import { evaluateNaturalBaseLines } from "./game-synthesizer";

// `libs/emotiona/contract/tests/suite/natural_base_lines.rs` checks these counts
// by resolving `game` and enumerating every stop combination in Rust.
const fixturePath = resolve(
  import.meta.dirname,
  "../../../../../libs/emotiona/contract/tests/fixtures/natural-base-lines.json",
);

const millionths = 1_000_000;
// Studio's default sample size for drafts above its exact enumeration limit.
const defaultSampleSpins = 8_192;
// Larger than the default so that the variance tolerance is narrower than the
// exact mean of the sampled cross-line term, and losing that term fails.
const sampleSpins = 131_072;
// Sampled estimates must lie within this many standard errors of the exact value.
const standardErrors = 4;

interface Case {
  readonly draft: string;
  readonly game: unknown;
  readonly combinations: number;
  readonly counts: ReadonlyMap<bigint, bigint>;
  readonly crossTermCounts: ReadonlyMap<bigint, bigint>;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected a fixture object.");
  }
  return value as Record<string, unknown>;
}

function counts(value: unknown): ReadonlyMap<bigint, bigint> {
  return new Map(
    Object.entries(record(value)).map(([amount, count]) => {
      if (!Number.isSafeInteger(count)) {
        throw new Error("Expected an integer fixture count.");
      }
      return [BigInt(amount), BigInt(count as number)];
    }),
  );
}

function readCase(draft: string): Case {
  const cases: unknown = JSON.parse(readFileSync(fixturePath, "utf8"));
  if (!Array.isArray(cases)) throw new Error("Expected fixture cases.");
  const found = cases.map(record).find((item) => item.draft === draft);
  if (!found || !Number.isSafeInteger(found.combinations)) {
    throw new Error(`Missing or invalid fixture case ${draft}.`);
  }
  return {
    draft,
    game: found.game,
    combinations: found.combinations as number,
    counts: counts(found.counts),
    crossTermCounts: counts(found.crossTermCounts),
  };
}

// First and second raw moments, summed exactly before converting to numbers.
function moments(
  distribution: ReadonlyMap<bigint, bigint>,
  combinations: number,
  unit: number,
): { readonly mean: number; readonly second: number } {
  let total = 0n;
  let first = 0n;
  let second = 0n;
  for (const [value, count] of distribution) {
    total += count;
    first += value * count;
    second += value * value * count;
  }
  expect(total).toBe(BigInt(combinations));
  return {
    mean: Number(first) / combinations / unit,
    second: Number(second) / combinations / unit ** 2,
  };
}

function expected({ counts, combinations }: Case) {
  const { mean, second } = moments(counts, combinations, millionths);
  return {
    rtp: mean,
    hitRate: 1 - Number(counts.get(0n) ?? 0n) / combinations,
    variance: second - mean ** 2,
  };
}

function metricsFor(draft: LinesDraft, fixture: Case) {
  expect(linesAuthoringJson(draft), `${fixture.draft} game`).toBe(
    JSON.stringify(fixture.game),
  );
  return evaluateNaturalBaseLines(draft);
}

describe("natural base lines parity with Rust enumeration", () => {
  it("matches pocketLines exactly", () => {
    const fixture = readCase("pocketLines");
    const exact = expected(fixture);
    const metrics = metricsFor(pocketLines, fixture);

    expect(metrics.evaluationMode).toBe("exact");
    expect(metrics.sampleCount).toBe(fixture.combinations);
    expect(metrics.rtp).toBeCloseTo(exact.rtp, 12);
    expect(metrics.hitRate).toBeCloseTo(exact.hitRate, 12);
    expect(metrics.sigma).toBeCloseTo(Math.sqrt(exact.variance), 12);
  });

  it("matches orchardQuick RTP exactly and its sampled statistics within error", () => {
    const fixture = readCase("orchardQuick");
    const exact = expected(fixture);
    const metrics = metricsFor(orchardQuick, fixture);

    expect(metrics.evaluationMode).toBe("sampled");
    expect(metrics.sampleCount).toBe(defaultSampleSpins);
    expect(metrics.rtp).toBeCloseTo(exact.rtp, 12);

    const sampled = evaluateNaturalBaseLines(orchardQuick, { sampleSpins });
    expect(sampled.evaluationMode).toBe("sampled");
    expect(sampled.sampleCount).toBe(sampleSpins);

    // A hit is a Bernoulli trial, so its standard error is √(p(1−p)/n).
    const hitError = Math.sqrt(
      (exact.hitRate * (1 - exact.hitRate)) / sampleSpins,
    );
    expect(Math.abs(sampled.hitRate - exact.hitRate)).toBeLessThan(
      standardErrors * hitError,
    );

    // Studio samples only the cross-line term of the variance; the single-line
    // terms are exact. The variance error is therefore that sample mean's.
    const cross = moments(
      fixture.crossTermCounts,
      fixture.combinations,
      millionths ** 2,
    );
    const varianceError = Math.sqrt(
      (cross.second - cross.mean ** 2) / sampleSpins,
    );
    expect(Math.abs(sampled.sigma ** 2 - exact.variance)).toBeLessThan(
      standardErrors * varianceError,
    );
  });
});
