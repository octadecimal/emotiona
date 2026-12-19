import {
  generationRecord,
  invalidGeneration,
  isCount,
  newGenerationId,
  readGenerationSample,
  requireGenerationOwner,
} from "../generation/client";
import type { SavedGenerationRun } from "../generation/selection";
import { maxComposedSteps } from "../round-contract/composed";
import {
  readRoundMaximumReturn,
  roundAward,
} from "../round-contract/maximum-return";
import type { MaximumReturnPolicy } from "../round-contract/maximum-return";
import { amount, object } from "../round-contract/wire";
import { wager } from "./report";

export type SampleSelection = {
  readonly owner: string;
  readonly run: SavedGenerationRun;
};

export type SampleSource = "natural" | "final";
export type Draw = {
  readonly payout: bigint;
  readonly featureEntries: number;
  readonly maximumReturn?: NonNullable<
    ReturnType<typeof readRoundMaximumReturn>
  >;
};
type SampleExecution = { cap: bigint; policy: MaximumReturnPolicy | undefined };
export const largeAward = 100n * wager;
export const seedPattern = /^[a-f0-9]{64}$/iu;

export async function readSample(
  selection: SampleSelection,
  source: SampleSource,
  seed: string,
  rounds: number,
  signal: AbortSignal,
  execution: SampleExecution,
) {
  const {
    owner,
    run: { id, inputDigest, resultDigest },
  } = selection;
  if (!seedPattern.test(seed)) invalidGeneration();
  const bytes = Array.from({ length: 32 }, (_, index) =>
    Number.parseInt(seed.slice(index * 2, index * 2 + 2), 16),
  );
  const reply = generationRecord(
    await readGenerationSample(
      id,
      { owner, inputDigest, resultDigest, source, seed: bytes, rounds },
      signal,
    ),
  );
  if (
    reply.version !== 1 ||
    reply.inputDigest !== inputDigest ||
    reply.resultDigest !== resultDigest ||
    reply.source !== source ||
    !Array.isArray(reply.seed) ||
    reply.seed.length !== bytes.length ||
    !bytes.every((byte, index) => byte === (reply.seed as unknown[])[index]) ||
    !Array.isArray(reply.draws) ||
    reply.draws.length !== rounds
  )
    invalidGeneration();
  const rows: unknown[] = reply.draws;
  const draws = rows.map((row) => readSampleDraw(row, source, execution));
  await requireGenerationOwner(owner, signal);
  return draws;
}

export function readSampleDraw(
  input: unknown,
  source: SampleSource,
  { cap, policy }: SampleExecution,
): Draw {
  const row = object(
    input,
    policy ? "payout featureEntries maximumReturn" : "payout featureEntries",
  );
  const payout =
    source === "natural" && policy
      ? roundAward(row.payout)
      : amount(row.payout);
  const featureEntries = row.featureEntries;
  if (!isCount(featureEntries, maxComposedSteps)) invalidGeneration();
  const maximumReturn = readRoundMaximumReturn(row.maximumReturn);
  if (!policy) {
    if (payout > cap) invalidGeneration();
    return { payout, featureEntries };
  }
  if (
    maximumReturn?.policy.kind !== policy.kind ||
    maximumReturn.policy.version !== policy.version
  )
    return invalidGeneration();
  const { rawAward, creditedAward, poolEligible } = maximumReturn;
  const clipped = policy.kind === "capped-continuation" && rawAward > cap;
  const excluded = policy.kind === "pool-exclusion" && rawAward > cap;
  if (
    creditedAward !== (clipped ? cap : rawAward) ||
    payout !== creditedAward ||
    poolEligible === excluded ||
    (source === "final" && excluded)
  )
    return invalidGeneration();
  return { payout, featureEntries, maximumReturn };
}

export function freshSeed() {
  return newGenerationId() + newGenerationId();
}

export function describeSession(
  draws: readonly Draw[],
  id: number,
  wagerCost: bigint = wager,
) {
  const effectiveWager = wagerCost > 0n ? wagerCost : wager;
  const path = [0n];
  let net = 0n;
  let high = 0n;
  let drawdown = 0n;
  let largest = 0n;
  let loss = 0;
  let win = 0;
  let longestLoss = 0;
  let longestWin = 0;
  let featureEntries = 0;
  let featureRounds = 0;
  for (const draw of draws) {
    net += draw.payout - effectiveWager;
    path.push(net);
    if (net > high) high = net;
    if (high - net > drawdown) drawdown = high - net;
    if (draw.payout > largest) largest = draw.payout;
    loss = draw.payout < effectiveWager ? loss + 1 : 0;
    win = draw.payout > effectiveWager ? win + 1 : 0;
    longestLoss = Math.max(longestLoss, loss);
    longestWin = Math.max(longestWin, win);
    featureEntries += draw.featureEntries;
    if (draw.featureEntries > 0) featureRounds += 1;
  }
  return {
    id,
    draws,
    path,
    net,
    drawdown,
    largest,
    longestLoss,
    longestWin,
    featureEntries,
    featureRounds,
    total: net + BigInt(draws.length) * effectiveWager,
  };
}

export function describeSessions(
  draws: readonly Draw[],
  length: number,
  wagerCost: bigint = wager,
) {
  const effectiveWager = wagerCost > 0n ? wagerCost : wager;
  const largeThreshold = 100n * effectiveWager;
  const ranked = [];
  let total = 0n;
  let ahead = 0;
  let withLargeAward = 0;
  let withFeature = 0;
  for (let start = 0; start < draws.length; start += length) {
    const session = describeSession(
      draws.slice(start, start + length),
      ranked.length + 1,
      effectiveWager,
    );
    ranked.push(session);
    total += session.total;
    if (session.net > 0n) ahead += 1;
    if (session.largest >= largeThreshold) withLargeAward += 1;
    if (session.featureRounds) withFeature += 1;
  }
  ranked.sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.id - b.id));
  return { ranked, total, ahead, withLargeAward, withFeature };
}

export function checkpoints(
  draws: readonly Draw[],
  sizes: readonly number[],
  wagerCost: bigint = wager,
) {
  const effectiveWager = wagerCost > 0n ? wagerCost : wager;
  const largeThreshold = 100n * effectiveWager;
  let rounds = 0;
  let total = 0n;
  let sumOfSquares = 0n;
  let largeAwards = 0;
  return sizes.map((size) => {
    for (const { payout } of draws.slice(rounds, size)) {
      rounds += 1;
      total += payout;
      sumOfSquares += payout * payout;
      if (payout >= largeThreshold) largeAwards += 1;
    }
    const mean = Number(total) / rounds / Number(effectiveWager);
    // Keep the difference exact before converting to wager units. Close
    // awards near the amount limit can round to the same floating point value.
    const varianceNumerator = BigInt(rounds) * sumOfSquares - total * total;
    const standardError =
      rounds > 1
        ? Math.sqrt(Number(varianceNumerator) / (rounds ** 2 * (rounds - 1))) /
          Number(effectiveWager)
        : null;
    const halfWidth = standardError ? 1.96 * standardError : null;
    return { rounds, mean, standardError, halfWidth, largeAwards };
  });
}
