import {
  composedEvaluatorVersion,
  composedMathTag,
  readWagerMode,
  wagerModeCost,
  type WagerMode,
} from "../round-contract/composed";
import {
  digestPattern,
  generationRecord,
  invalidGeneration,
  isCount,
  maxSeedBudget,
} from "../generation/client";
import type { Analysis } from "./evidence";

function positiveVersion(input: unknown): input is number {
  return isCount(input, 100) && input > 0;
}

function linesExecution(input: unknown) {
  if (!Array.isArray(input) || input.length !== 10) return null;
  const entries: unknown[] = input;
  const [tag, snapshot, definition, evaluator, stream, mode, , source] =
    entries;
  if (
    tag !== "emotiona-lines-math" ||
    !positiveVersion(snapshot) ||
    !positiveVersion(definition) ||
    !positiveVersion(evaluator) ||
    !positiveVersion(stream) ||
    typeof mode !== "string"
  )
    return null;
  const reelModel =
    Array.isArray(source) && source.length === 5
      ? "Cyclic strips"
      : source !== null &&
          typeof source === "object" &&
          "independentWeights" in source &&
          Array.isArray(source.independentWeights)
        ? "Independent cells"
        : null;
  return reelModel
    ? { snapshot, definition, evaluator, stream, mode, reelModel }
    : null;
}

function wrappedExecution(input: unknown) {
  const entries: unknown[] = Array.isArray(input) ? input : [];
  const [tag, version, math] = entries;
  if (tag === "emotiona-win-rules-math") {
    const base = linesExecution(math);
    return entries.length === 4 && positiveVersion(version) && base
      ? { base, winRules: version }
      : null;
  }
  const base = linesExecution(input);
  return base ? { base, winRules: null } : null;
}

function composedReelModel(source: unknown) {
  if (Array.isArray(source) && source.length > 0) return "Cyclic strips";
  if (
    source !== null &&
    typeof source === "object" &&
    "independentWeights" in source &&
    Array.isArray(source.independentWeights)
  )
    return "Independent cells";
  return null;
}

function composedExecution(input: unknown) {
  if (!Array.isArray(input) || (input.length !== 8 && input.length !== 9))
    return null;
  const [
    tag,
    evaluator,
    stream,
    dimensions,
    ,
    baseTuple,
    featureOverrides,
    features,
    rawWagerMode,
  ] = input as unknown[];
  let wagerMode: WagerMode | undefined;
  if (input.length === 9) {
    if (rawWagerMode === null || rawWagerMode === undefined) return null;
    try {
      wagerMode = readWagerMode(rawWagerMode);
    } catch {
      return null;
    }
  }
  if (
    tag !== composedMathTag ||
    evaluator !== composedEvaluatorVersion ||
    !positiveVersion(stream) ||
    typeof dimensions !== "object" ||
    dimensions === null ||
    !Array.isArray(baseTuple) ||
    baseTuple.length !== 7 ||
    !Array.isArray(featureOverrides) ||
    !Array.isArray(features)
  )
    return null;
  const dims = dimensions as Record<string, unknown>;
  if (!positiveVersion(dims.reels) || !positiveVersion(dims.rows)) return null;
  const [mode, , source] = baseTuple as unknown[];
  const reelModel = composedReelModel(source);
  if (typeof mode !== "string" || !reelModel) return null;
  const overrideModels = new Map<string, string>();
  for (const entry of featureOverrides) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [overrideMode, sparse] = entry as unknown[];
    if (
      typeof overrideMode !== "string" ||
      typeof sparse !== "object" ||
      sparse === null ||
      Array.isArray(sparse)
    )
      return null;
    const record = sparse as Record<string, unknown>;
    if (record.source !== undefined) {
      const overrideModel = composedReelModel(record.source);
      if (!overrideModel) return null;
      overrideModels.set(overrideMode, overrideModel);
    }
  }
  const featureModes: {
    modeId: string;
    kind: string;
    reelModel: string;
  }[] = [];
  for (const feature of features) {
    if (typeof feature !== "object" || feature === null) return null;
    const record = feature as Record<string, unknown>;
    const behavior = record.behavior;
    if (
      typeof record.modeId !== "string" ||
      typeof behavior !== "object" ||
      behavior === null ||
      !("kind" in behavior) ||
      typeof behavior.kind !== "string"
    )
      return null;
    featureModes.push({
      modeId: record.modeId,
      kind: behavior.kind,
      reelModel: overrideModels.get(record.modeId) ?? reelModel,
    });
  }
  return {
    base: {
      snapshot: 1,
      definition: 1,
      evaluator,
      stream,
      mode,
      reelModel,
    },
    winRules: evaluator,
    freeSpins: null,
    composed: {
      dimensions: { reels: dims.reels, rows: dims.rows },
      features: featureModes,
      ...(wagerMode !== undefined ? { wagerMode } : {}),
    },
  };
}

function execution(input: unknown) {
  const entries: unknown[] = Array.isArray(input) ? input : [];
  if (entries[0] === composedMathTag) {
    return composedExecution(input);
  }
  if (entries[0] === "emotiona-free-spins-math") {
    const [, version, math, featureMath] = entries;
    const base = wrappedExecution(math);
    const feature = linesExecution(featureMath);
    return entries.length === 5 &&
      positiveVersion(version) &&
      base?.winRules &&
      feature
      ? { ...base, freeSpins: { version, math: feature } }
      : null;
  }
  if (entries[0] === "emotiona-grid-effects-math") {
    const [, version, math] = entries;
    const base = wrappedExecution(math);
    return entries.length === 4 && positiveVersion(version) && base
      ? { ...base, freeSpins: null, gridEffects: version }
      : null;
  }
  const base = wrappedExecution(input);
  return base ? { ...base, freeSpins: null } : null;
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
  const wrapped = canonical[0] === "emotiona-maximum-return-math";
  const policy = wrapped ? generationRecord(canonical[2]) : null;
  if (
    typeof snapshotHash !== "string" ||
    !digestPattern.test(snapshotHash) ||
    typeof planHash !== "string" ||
    !digestPattern.test(planHash) ||
    typeof runHash !== "string" ||
    !digestPattern.test(runHash) ||
    !isCount(seedBudget, maxSeedBudget) ||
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
  const parsedExecution = execution(
    wrapped && canonical.length === 3 ? canonical[1] : snapshot,
  );
  const wagerMode =
    parsedExecution && "composed" in parsedExecution
      ? parsedExecution.composed.wagerMode
      : undefined;
  return {
    math: snapshotHash,
    plan: planHash,
    run: runHash,
    revision: revisionId,
    execution: parsedExecution,
    wager: wagerModeCost(wagerMode),
    ...(wagerMode !== undefined ? { wagerMode } : {}),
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
    JSON.stringify(left.execution) !== JSON.stringify(right.execution)
  )
    issues.push(
      "Execution versions, game modes or reel models differ or are unavailable.",
    );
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
