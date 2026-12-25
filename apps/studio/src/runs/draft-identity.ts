import { resolveLines } from "../round-contract/resolution";
import { linesAuthoringJson, type LinesDraft } from "../model/lines-draft";
import { resolveActiveTargets } from "../model/active-targets";
import { feasibilityPlan } from "./feasibility-client";
import { buildAllocationLedger } from "../model/lines-allocation";
import {
  digestPattern,
  generationRecord,
  invalidGeneration,
  isCount,
} from "./client";

export interface RunDraftIdentity {
  mathHash: string;
  payoutPlan: string | null;
}

const diversityKeys = [
  "distinctSeeds",
  "grids",
  "patterns",
  "experiences",
] as const;

function unsigned(value: unknown) {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,4095})$/u.test(value))
    invalidGeneration();
  return value;
}

function ratio(value: unknown) {
  if (value === null) return null;
  const { numerator, denominator } = generationRecord(value);
  if (denominator === "0") invalidGeneration();
  return [unsigned(numerator), unsigned(denominator)];
}

function minima(value: unknown) {
  const record = value === undefined ? {} : generationRecord(value);
  return diversityKeys.map((key) => {
    const count = record[key] ?? 0;
    if (!isCount(count)) invalidGeneration();
    return count;
  });
}

function rows(
  value: unknown,
  normalize: (row: Record<string, unknown>) => unknown[],
) {
  if (!Array.isArray(value) || value.length > 1024) invalidGeneration();
  return Array.from(value, (row: unknown) =>
    JSON.stringify(normalize(generationRecord(row))),
  ).sort();
}

// Compare the payout plan that was submitted, independent of the support
// discovered by that run. The service fills omitted diversity minima with zero.
function payoutPlanKey(value: unknown) {
  const { cap, hitRate, rtp, exacts, ranges } = generationRecord(value);
  return JSON.stringify([
    unsigned(cap),
    ratio(hitRate),
    ratio(rtp),
    rows(exacts, (row) => [
      unsigned(row.payout),
      ratio(row.probability),
      minima(row.minima),
    ]),
    rows(ranges, (row) => [
      unsigned(row.lower),
      unsigned(row.upper),
      ratio(row.probability),
      ratio(row.mean),
      minima(row.minima),
      minima(row.rangeMinima),
    ]),
  ]);
}

export function readRunDraft(input: unknown): RunDraftIdentity | null {
  const data = generationRecord(input);
  const { snapshotHash, driver } = data;
  if (
    driver !== "lines-generation-v1" ||
    typeof snapshotHash !== "string" ||
    !digestPattern.test(snapshotHash)
  )
    return null;
  try {
    return { mathHash: snapshotHash, payoutPlan: payoutPlanKey(data.plan) };
  } catch {
    return { mathHash: snapshotHash, payoutPlan: null };
  }
}

/**
 * Drafts with the same key have the same identity, and a key costs far less.
 * Names, the theme and feature targets are absent from both.
 */
export function runDraftKey(value: LinesDraft): string {
  const { mix, wager } = resolveActiveTargets(value);
  const plan = JSON.stringify(
    { ...mix, roundTargets: undefined },
    (_key, part: unknown) =>
      typeof part === "bigint" ? part.toString() : part,
  );
  return `${linesAuthoringJson(value)}\n${wager}\n${plan}`;
}

export async function currentRunDraft(
  value: LinesDraft,
): Promise<RunDraftIdentity> {
  const { mathHash } = await resolveLines(linesAuthoringJson(value));
  const active = resolveActiveTargets(value);
  return {
    mathHash,
    payoutPlan: payoutPlanKey(
      feasibilityPlan(buildAllocationLedger(active.mix, active.wager)),
    ),
  };
}
