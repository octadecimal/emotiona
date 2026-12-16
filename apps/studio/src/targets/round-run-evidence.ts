import { generationRecord, invalidGeneration } from "../generation/client";
import { verifyGenerationArtifacts } from "../generation/selection";
import type { SavedGenerationRun } from "../generation/selection";
import { resolveLines } from "../round-contract/resolution";
import { amount, array } from "../round-contract/wire";
import type { LinesAllocationLedger } from "./lines-allocation";
import { seedHex } from "./round-evidence";
import {
  matchesPayout,
  mixConstraints,
  payoutScopeLabel,
} from "./round-partitions";

export const maxAssistedSeeds = 32;

type RetainedSeed = { seed: string; payout: bigint };

export function selectRetainedSeeds(
  value: unknown,
  ledger: LinesAllocationLedger,
) {
  const { buckets } = generationRecord(generationRecord(value).pool);
  if (!Array.isArray(buckets) || buckets.length > 1024) invalidGeneration();

  const seen = new Set<string>();
  const groups = array(buckets, (value) => {
    const bucket = generationRecord(value);
    const payout = amount(bucket.payout);
    if (
      payout > ledger.cap ||
      !Array.isArray(bucket.outcomes) ||
      bucket.outcomes.length > 4096
    )
      invalidGeneration();
    return array(bucket.outcomes, (value) => {
      const outcome = generationRecord(value);
      const seed = seedHex(outcome.seed);
      if (
        seen.has(seed) ||
        amount(outcome.payout) !== payout ||
        seen.size >= 4096
      )
        invalidGeneration();
      seen.add(seed);
      return { seed, payout };
    });
  });
  const positive = mixConstraints(ledger).filter(
    ({ metric, value }) => metric === "chance" && value.numerator > 0n,
  );
  const eligible = groups.filter(
    ([first]) =>
      first && positive.some(({ scope }) => matchesPayout(first.payout, scope)),
  );

  // Give every observed payout a replay before spending the budget on variants.
  // Cover each positive exact or range remainder before extra keys in a range.
  const representatives = positive.flatMap(({ scope }) => {
    const first = eligible.find(
      ([row]) => row && matchesPayout(row.payout, scope),
    )?.[0];
    return first ? [{ seed: first, scope }] : [];
  });
  const seeds: RetainedSeed[] = representatives
    .slice(0, maxAssistedSeeds)
    .map(({ seed }) => seed);
  const selected = new Set(seeds.map(({ seed }) => seed));
  for (let depth = 0; seeds.length < maxAssistedSeeds; depth++) {
    const next = eligible.flatMap((bucket) => {
      const row = bucket[depth];
      return row ? [row] : [];
    });
    if (!next.length) break;
    seeds.push(
      ...next
        .filter(({ seed }) => !selected.has(seed))
        .slice(0, maxAssistedSeeds - seeds.length),
    );
  }
  return {
    seeds,
    eligibleCount: eligible.reduce((total, bucket) => total + bucket.length, 0),
    omittedScopes: representatives
      .slice(maxAssistedSeeds)
      .flatMap(({ scope }) => {
        const label = payoutScopeLabel(scope);
        return label ? [label] : [];
      }),
  };
}

export async function retainedRoundSeeds(
  run: SavedGenerationRun,
  owner: string,
  ledger: LinesAllocationLedger,
  authoring: string,
  signal: AbortSignal,
) {
  const { job, input, result } = await verifyGenerationArtifacts(
    run,
    owner,
    signal,
  );
  const { mathHash } = await resolveLines(authoring);
  if (mathHash !== job.snapshotHash)
    throw new Error("The selected generation run uses different game math.");
  const plan = generationRecord(generationRecord(input.data).plan);
  const identity = generationRecord(
    generationRecord(generationRecord(result.data).allocation).identity,
  );
  if (
    identity.mathHash !== job.snapshotHash ||
    amount(plan.cap) !== ledger.cap ||
    amount(identity.cap) !== ledger.cap
  ) {
    throw new Error(
      "The selected generation run has a different payout cap or snapshot.",
    );
  }
  return {
    ...selectRetainedSeeds(result.data, ledger),
    snapshotId: job.snapshotHash,
  };
}
