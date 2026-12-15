import {
  binaryProbability,
  formatOddsPercent,
  parseOddsPercent,
  thresholdUnits,
  WHOLE_PROBABILITY,
} from "./payout-decimals";
import {
  BUCKETS,
  bucketValues,
  expectedCandidateRtp,
  projectRetained,
  projectSupply,
} from "./payout-projections";
import type {
  RetainedProjection,
  SupplyProjection,
} from "./payout-projections";
import {
  decodePlan,
  MAX_COUNT,
  parseRunSpec,
  serializeRunSpec,
} from "./service";
import type { Bucket, ByBucket, Plan, QuotaSpec, RunSpec } from "./service";

type EditField = "odds" | "quotas";
type Balance = "auto" | "manual";

interface Entry<T> {
  readonly text: string;
  readonly value: T | null;
}

interface Edit<T> {
  readonly balance: Balance;
  readonly entries: ByBucket<Entry<T>>;
  readonly zeroBaseline: T | null;
}

export interface PayoutPlanRequest {
  readonly spec: RunSpec;
  readonly key: string;
}

type PlanState =
  | { readonly status: "idle" }
  | { readonly status: "pending"; readonly request: PayoutPlanRequest }
  | {
      readonly status: "failed";
      readonly request: PayoutPlanRequest;
      readonly message: string;
    }
  | {
      readonly status: "ready";
      readonly request: PayoutPlanRequest;
      readonly plan: Plan;
    };

export interface PayoutDraft {
  readonly opening: RunSpec;
  readonly openingPrefixes: ByBucket<bigint>;
  readonly odds: Edit<bigint>;
  readonly quotas: Edit<number> | null;
  readonly planning: PlanState;
  readonly fittedCounts: ByBucket<number> | null;
  readonly targetSigma: number | null;
}

export interface PayoutDraftIssue {
  readonly field: EditField;
  readonly bucket: Bucket | null;
  readonly code:
    "invalid-entry" | "invalid-total" | "collapsed-odds" | "unsupplied-quota";
  readonly message: string;
}

export interface PayoutDraftView {
  readonly odds: ByBucket<string>;
  readonly quotas: ByBucket<string> | null;
  readonly oddsBalance: Balance;
  readonly quotaBalance: Balance | null;
  readonly oddsDifference: string | null;
  readonly quotaDifference: number | null;
  readonly oddsZeroAdjustment: string | null;
  readonly quotaZeroAdjustment: number | null;
  readonly issues: readonly PayoutDraftIssue[];
  readonly spec: RunSpec | null;
  readonly planning: PlanState;
  readonly countsStatus:
    "explicit" | "fitted-pending" | "fitted-provisional" | "fitted-validated";
  readonly canStartExplicit: boolean;
  readonly canGenerate: boolean;
  readonly projection: {
    readonly candidateRtpPercent: number | null;
    readonly expectedCandidateCounts: ByBucket<number> | null;
    readonly supply: SupplyProjection;
    readonly retained: RetainedProjection | null;
  };
}

function entry<T>(text: string, value: T | null): Entry<T> {
  return Object.freeze({ text, value });
}

function quotaEntries(counts: ByBucket<number>): ByBucket<Entry<number>> {
  return bucketValues((bucket) =>
    entry(String(counts[bucket]), counts[bucket]),
  );
}

export function freezeSpec(spec: RunSpec): RunSpec {
  Object.freeze(spec.thresholds);
  if (spec.quotas.mode === "fixed") Object.freeze(spec.quotas.counts);
  Object.freeze(spec.quotas);
  return Object.freeze(spec);
}

const idle = Object.freeze({ status: "idle" } as const);

export function createPayoutDraft(input: RunSpec): PayoutDraft {
  const opening = freezeSpec(parseRunSpec(input));
  const openingPrefixes = bucketValues((bucket) =>
    thresholdUnits(opening.thresholds[bucket]),
  );
  const odds = bucketValues((bucket) => {
    const value = openingPrefixes[bucket] - (openingPrefixes[bucket - 1] ?? 0n);
    return entry(formatOddsPercent(value), value);
  });
  return Object.freeze({
    opening,
    openingPrefixes,
    odds: Object.freeze({
      balance: "auto",
      entries: odds,
      zeroBaseline: odds[0].value,
    }),
    quotas:
      opening.quotas.mode === "fixed"
        ? autoQuotas(opening.quotas.counts)
        : null,
    planning: idle,
    fittedCounts: null,
    targetSigma: null,
  });
}

function autoQuotas(counts: ByBucket<number>): Edit<number> {
  return Object.freeze({
    balance: "auto",
    entries: quotaEntries(counts),
    zeroBaseline: counts[0],
  });
}

function values<T>(entries: ByBucket<Entry<T>>): ByBucket<T> | null {
  if (entries.every((value) => value.value !== null)) {
    return entries.map((value) => value.value) as unknown as ByBucket<T>;
  }
  return null;
}

function effectiveOdds(draft: PayoutDraft): ByBucket<Entry<bigint>> {
  const { balance, entries } = draft.odds;
  if (balance === "manual") return entries;
  let zero = WHOLE_PROBABILITY;
  for (const bucket of BUCKETS.slice(1)) {
    const value = entries[bucket].value;
    if (value === null) return entries;
    zero -= value;
  }
  return bucketValues((bucket) =>
    bucket === 0 ? entry(formatOddsPercent(zero), zero) : entries[bucket],
  );
}

function effectiveQuotas(
  quotas: Edit<number>,
  poolSize: number,
): ByBucket<Entry<number>> {
  const { balance, entries } = quotas;
  if (balance === "manual") return entries;
  let zero = poolSize;
  for (const bucket of BUCKETS.slice(1)) {
    const value = entries[bucket].value;
    if (value === null) return entries;
    zero -= value;
  }
  return bucketValues((bucket) =>
    bucket === 0 ? entry(String(zero), zero) : entries[bucket],
  );
}

function signedPercent(value: bigint | null): string | null {
  return value === null
    ? null
    : (value > 0n ? "+" : "") + formatOddsPercent(value);
}

function inspectOdds(draft: PayoutDraft, issues: PayoutDraftIssue[]) {
  const entries = effectiveOdds(draft);
  for (const bucket of BUCKETS) {
    const value = entries[bucket].value;
    if (value === null || value < 0n || value > WHOLE_PROBABILITY) {
      issues.push({
        field: "odds",
        bucket,
        code: "invalid-entry",
        message:
          draft.odds.balance === "auto" && bucket === 0
            ? "Reduce the other odds so the balancing bucket can stay at or above zero."
            : "Enter odds from 0 to 100 percent with up to six decimal places.",
      });
    }
  }
  const parsedOdds = values(entries);
  const difference =
    parsedOdds === null
      ? null
      : parsedOdds.reduce((sum, odds) => sum + odds, 0n) - WHOLE_PROBABILITY;
  if (difference !== null && difference !== 0n) {
    issues.push({
      field: "odds",
      bucket: null,
      code: "invalid-total",
      message: "Adjust the odds so they total 100 percent.",
    });
  }

  const zero = parsedOdds?.[0];
  const baselineZero = draft.odds.zeroBaseline;
  const adjustment =
    zero !== undefined && baselineZero !== null && zero !== baselineZero
      ? signedPercent(zero - baselineZero)
      : null;
  const usableOdds = issues.some((issue) => issue.code === "invalid-entry")
    ? null
    : parsedOdds;
  let thresholds: ByBucket<number> | null = null;
  if (usableOdds && difference === 0n) {
    let prefix = 0n;
    const candidateThresholds = bucketValues((bucket) => {
      prefix += usableOdds[bucket];
      if (bucket === 8) return 1;
      return prefix === draft.openingPrefixes[bucket]
        ? draft.opening.thresholds[bucket]
        : binaryProbability(prefix);
    });
    for (const bucket of BUCKETS) {
      if (
        usableOdds[bucket] > 0n &&
        candidateThresholds[bucket] === (candidateThresholds[bucket - 1] ?? 0)
      ) {
        issues.push({
          field: "odds",
          bucket,
          code: "collapsed-odds",
          message:
            "These positive odds are too small to distinguish at this cutpoint.",
        });
      }
    }
    thresholds = candidateThresholds.every(
      (value, bucket) => value === draft.opening.thresholds[bucket],
    )
      ? draft.opening.thresholds
      : candidateThresholds;
  }
  return {
    entries,
    usableOdds,
    thresholds,
    difference: signedPercent(difference),
    adjustment,
  };
}

function inspectQuotas(draft: PayoutDraft, issues: PayoutDraftIssue[]) {
  if (!draft.quotas) {
    return {
      entries: null,
      counts: draft.fittedCounts,
      difference: null,
      adjustment: null,
    };
  }
  const entries = effectiveQuotas(draft.quotas, draft.opening.poolSize);
  let entriesValid = true;
  for (const bucket of BUCKETS) {
    const value = entries[bucket].value;
    if (value === null || value < 0) {
      entriesValid = false;
      issues.push({
        field: "quotas",
        bucket,
        code: "invalid-entry",
        message:
          draft.quotas.balance === "auto" && bucket === 0
            ? "Reduce the other quotas so the balancing bucket can stay at or above zero."
            : `Enter a whole quota from 0 to ${MAX_COUNT.toLocaleString("en-US")}.`,
      });
    }
  }
  const counts = values(entries);
  const difference =
    counts === null
      ? null
      : counts.reduce((sum, count) => sum + count, 0) - draft.opening.poolSize;
  if (difference !== null && difference !== 0) {
    issues.push({
      field: "quotas",
      bucket: null,
      code: "invalid-total",
      message: "Adjust the quotas so they total the retained pool size.",
    });
  }
  const zero = counts?.[0];
  const baselineZero = draft.quotas.zeroBaseline;
  const adjustment =
    zero !== undefined && baselineZero !== null && zero !== baselineZero
      ? zero - baselineZero
      : null;
  return {
    entries,
    counts: entriesValid ? counts : null,
    difference,
    adjustment,
  };
}

export function inspectPayoutDraft(draft: PayoutDraft): PayoutDraftView {
  const issues: PayoutDraftIssue[] = [];
  const odds = inspectOdds(draft, issues);
  const quotas = inspectQuotas(draft, issues);
  const { thresholds, usableOdds } = odds;
  const probabilities =
    thresholds !== null
      ? bucketValues(
          (bucket) => thresholds[bucket] - (thresholds[bucket - 1] ?? 0),
        )
      : usableOdds &&
        bucketValues((bucket) => binaryProbability(usableOdds[bucket]));
  if (probabilities && quotas.counts) {
    const counts = quotas.counts;
    for (const bucket of BUCKETS) {
      if (counts[bucket] > 0 && probabilities[bucket] === 0) {
        issues.push({
          field: "odds",
          bucket,
          code: "unsupplied-quota",
          message: "Give this bucket positive odds or remove its quota.",
        });
      }
    }
  }
  const quotaSpec: QuotaSpec | null =
    draft.quotas === null
      ? { mode: "fitted" }
      : quotas.counts && { mode: "fixed", counts: quotas.counts };
  const spec =
    issues.length === 0 && thresholds && quotaSpec
      ? freezeSpec({
          ...parseRunSpec({ ...draft.opening, quotas: quotaSpec, thresholds }),
          thresholds,
        })
      : null;
  const { planning } = draft;
  return {
    odds: bucketValues((bucket) => odds.entries[bucket].text),
    quotas: quotas.entries
      ? bucketValues((bucket) => quotas.entries?.[bucket].text ?? "")
      : quotas.counts &&
        bucketValues((bucket) => String(quotas.counts?.[bucket])),
    oddsBalance: draft.odds.balance,
    quotaBalance: draft.quotas?.balance ?? null,
    oddsDifference: odds.difference,
    quotaDifference: quotas.difference,
    oddsZeroAdjustment: odds.adjustment,
    quotaZeroAdjustment: quotas.adjustment,
    issues,
    spec,
    planning,
    countsStatus:
      draft.quotas !== null
        ? "explicit"
        : planning.status === "ready"
          ? "fitted-validated"
          : draft.fittedCounts
            ? "fitted-provisional"
            : "fitted-pending",
    canStartExplicit:
      draft.quotas === null && planning.status === "ready" && spec !== null,
    canGenerate: planning.status === "ready" && spec !== null,
    projection: {
      candidateRtpPercent: usableOdds && expectedCandidateRtp(usableOdds),
      expectedCandidateCounts:
        probabilities &&
        bucketValues((bucket) => probabilities[bucket] * draft.opening.budget),
      supply: projectSupply(probabilities, quotas.counts),
      retained:
        quotas.counts &&
        projectRetained(draft.opening, quotas.counts, draft.targetSigma),
    },
  };
}

function updateDraft(
  draft: PayoutDraft,
  edits: Pick<PayoutDraft, "odds" | "quotas">,
): PayoutDraft {
  if (edits.odds === draft.odds && edits.quotas === draft.quotas) return draft;
  const next = { ...draft, ...edits };
  if (next.planning.status !== "idle") {
    const { spec } = inspectPayoutDraft(next);
    if (!spec || serializeRunSpec(spec) !== next.planning.request.key) {
      next.planning = idle;
    }
  }
  return Object.freeze(next);
}

function editEntry<T>(
  edit: Edit<T>,
  bucket: Bucket,
  text: string,
  parse: (text: string) => T | null,
): Edit<T> {
  if (
    (edit.balance === "auto" && bucket === 0) ||
    edit.entries[bucket].text === text
  ) {
    return edit;
  }
  const next = entry(text, parse(text));
  const entries = bucketValues((index) =>
    index === bucket ? next : edit.entries[index],
  );
  return Object.freeze({
    ...edit,
    entries,
    zeroBaseline:
      bucket === 0 ? (next.value ?? edit.zeroBaseline) : edit.zeroBaseline,
  });
}

export function editPayoutOdds(
  draft: PayoutDraft,
  bucket: Bucket,
  text: string,
): PayoutDraft {
  return updateDraft(draft, {
    odds: editEntry(draft.odds, bucket, text, parseOddsPercent),
    quotas: draft.quotas,
  });
}

function parseQuota(text: string): number | null {
  const count = Number(text);
  return /^\d+$/u.test(text.trim()) && count <= MAX_COUNT ? count : null;
}

export function editPayoutQuota(
  draft: PayoutDraft,
  bucket: Bucket,
  text: string,
): PayoutDraft {
  return updateDraft(draft, {
    odds: draft.odds,
    quotas: draft.quotas && editEntry(draft.quotas, bucket, text, parseQuota),
  });
}

export function setPayoutBalance(
  draft: PayoutDraft,
  field: EditField,
  balance: Balance,
): PayoutDraft {
  if (field === "odds" && draft.odds.balance !== balance) {
    return updateDraft(draft, {
      odds: Object.freeze({
        ...draft.odds,
        balance,
        entries: effectiveOdds(draft),
      }),
      quotas: draft.quotas,
    });
  }
  if (field === "quotas" && draft.quotas && draft.quotas.balance !== balance) {
    return updateDraft(draft, {
      odds: draft.odds,
      quotas: Object.freeze({
        ...draft.quotas,
        balance,
        entries: effectiveQuotas(draft.quotas, draft.opening.poolSize),
      }),
    });
  }
  return draft;
}

export function restorePayoutEdit(
  draft: PayoutDraft,
  snapshot: PayoutDraft,
  field: EditField,
): PayoutDraft {
  if (draft.opening !== snapshot.opening) return draft;
  return updateDraft(
    draft,
    field === "odds"
      ? { odds: snapshot.odds, quotas: draft.quotas }
      : { odds: draft.odds, quotas: snapshot.quotas },
  );
}

export function restorePayoutDraft(
  draft: PayoutDraft,
  snapshot: PayoutDraft,
): PayoutDraft {
  return draft.opening === snapshot.opening
    ? updateDraft(draft, { odds: snapshot.odds, quotas: snapshot.quotas })
    : draft;
}

export function beginPayoutPlan(draft: PayoutDraft): {
  readonly draft: PayoutDraft;
  readonly request: PayoutPlanRequest;
} | null {
  if (draft.planning.status === "pending" || draft.planning.status === "ready")
    return null;
  const { spec } = inspectPayoutDraft(draft);
  if (!spec) return null;
  const request = Object.freeze({ spec, key: serializeRunSpec(spec) });
  const planning = Object.freeze({ status: "pending", request } as const);
  return { draft: Object.freeze({ ...draft, planning }), request };
}

export function finishPayoutPlan(
  draft: PayoutDraft,
  request: PayoutPlanRequest,
  result: { readonly plan: unknown } | { readonly error: unknown },
): PayoutDraft {
  if (draft.planning.status !== "pending" || draft.planning.request !== request)
    return draft;
  try {
    if ("error" in result) throw result.error;
    const plan = decodePlan(result.plan, request.spec);
    Object.freeze(plan.quotas);
    Object.freeze(plan.rtpContributionPoints);
    const fittedCounts =
      request.spec.quotas.mode === "fitted" ? plan.quotas : draft.fittedCounts;
    const planning = Object.freeze({
      status: "ready",
      request,
      plan: Object.freeze(plan),
    } as const);
    return Object.freeze({
      ...draft,
      planning,
      fittedCounts,
      targetSigma: plan.targetSigma,
    });
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : "The planning request failed.";
    const message = `${detail} Retry planning to validate these settings.`;
    const planning = Object.freeze({
      status: "failed",
      request,
      message,
    } as const);
    return Object.freeze({ ...draft, planning });
  }
}

export function startExplicitQuotas(draft: PayoutDraft): PayoutDraft {
  if (draft.quotas !== null || draft.planning.status !== "ready") return draft;
  return updateDraft(draft, {
    odds: draft.odds,
    quotas: autoQuotas(draft.planning.plan.quotas),
  });
}

export function selectFittedQuotas(draft: PayoutDraft): PayoutDraft {
  return updateDraft(draft, { odds: draft.odds, quotas: null });
}
