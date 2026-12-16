import {
  digestPattern,
  generationRecord,
  invalidGeneration,
  isCount,
} from "../generation/client";
import type { Analysis } from "./evidence";

function versions(snapshot: unknown) {
  let base: unknown = snapshot;
  let wrapper: number | undefined;
  for (let depth = 0; depth < 5 && Array.isArray(base); depth += 1) {
    const entries: unknown[] = base;
    const [tag, version] = entries;
    if (tag === "emotiona-maximum-return-math") {
      base = entries[1];
      continue;
    }
    if (!isCount(version, 100) || version === 0) break;
    if (tag === "emotiona-lines-math") {
      const evaluator = wrapper ?? entries[3];
      const stream = entries[4];
      if (
        isCount(evaluator, 100) &&
        evaluator > 0 &&
        isCount(stream, 100) &&
        stream > 0 &&
        typeof entries[5] === "string"
      )
        return { evaluator, stream, mode: entries[5] };
      break;
    }
    if (tag !== "emotiona-win-rules-math" && tag !== "emotiona-free-spins-math")
      break;
    wrapper ??= version;
    base = entries[2];
  }
  return null;
}

export function comparisonIdentity(input: unknown) {
  const {
    snapshot,
    snapshotHash,
    planHash,
    runHash,
    revision,
    initialSettings,
    seedBudget,
  } = generationRecord(input);
  const { seedPrefix } = generationRecord(initialSettings);
  const canonical: unknown[] = Array.isArray(snapshot) ? snapshot : [];
  const policy =
    canonical[0] === "emotiona-maximum-return-math"
      ? generationRecord(canonical[2])
      : null;
  if (
    typeof snapshotHash !== "string" ||
    !digestPattern.test(snapshotHash) ||
    typeof planHash !== "string" ||
    !digestPattern.test(planHash) ||
    typeof runHash !== "string" ||
    !digestPattern.test(runHash) ||
    !isCount(seedBudget, 4096) ||
    !Array.isArray(seedPrefix) ||
    seedPrefix.length !== 24 ||
    !seedPrefix.every((byte: unknown) => isCount(byte, 255))
  )
    invalidGeneration();
  const revisionId =
    revision === null ? null : generationRecord(revision).revisionId;
  if (
    revisionId !== null &&
    (typeof revisionId !== "string" || revisionId.length > 64)
  )
    invalidGeneration();
  const limitPolicy =
    policy === null
      ? "Historical hard stop"
      : policy.version === 1 &&
          typeof policy.kind === "string" &&
          ["capped-continuation", "natural-limit", "pool-exclusion"].includes(
            policy.kind,
          )
        ? policy.kind
        : null;
  return {
    math: snapshotHash,
    plan: planHash,
    run: runHash,
    revision: revisionId,
    execution: versions(snapshot),
    limitPolicy,
    prefix: seedPrefix.join(","),
    budget: seedBudget,
  };
}

type Identity = ReturnType<typeof comparisonIdentity>;

export function compatibility(
  left: Identity,
  right: Identity,
  a: Analysis,
  b: Analysis,
) {
  const issues: string[] = [];
  if (
    !left.execution ||
    !right.execution ||
    left.execution.evaluator !== right.execution.evaluator ||
    left.execution.stream !== right.execution.stream ||
    left.execution.mode !== right.execution.mode
  )
    issues.push("Execution versions or game modes differ or are unavailable.");
  if (a.cap !== b.cap) issues.push("Configured payout caps differ.");
  if (
    !left.limitPolicy ||
    !right.limitPolicy ||
    left.limitPolicy !== right.limitPolicy
  )
    issues.push("Maximum return policies differ or are unavailable.");
  return {
    issues,
    exactNatural:
      a.natural.method === "enumerated" && b.natural.method === "enumerated",
    completeFinal:
      a.final.missing.numerator === 0n &&
      b.final.missing.numerator === 0n &&
      left.plan === right.plan,
    samePlan: left.plan === right.plan,
    sameMath: left.math === right.math,
    sameSearch: left.prefix === right.prefix && left.budget === right.budget,
  };
}
