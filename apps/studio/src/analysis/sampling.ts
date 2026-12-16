import {
  generationRecord,
  invalidGeneration,
  isCount,
  newGenerationId,
  readGenerationSample,
  requireGenerationOwner,
} from "../generation/client";
import type { SavedGenerationRun } from "../generation/selection";
import { wager } from "./report";

export type SampleSelection = {
  readonly owner: string;
  readonly run: SavedGenerationRun;
};

export type SampleSource = "natural" | "final";
export type Draw = { readonly payout: bigint; readonly featureEntries: number };
export const largeAward = 100n * wager;
export const seedPattern = /^[a-f0-9]{64}$/iu;

export async function readSample(
  selection: SampleSelection,
  source: SampleSource,
  seed: string,
  rounds: number,
  signal: AbortSignal,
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
  const draws = rows.map((row): Draw => {
    const { payout, featureEntries } = generationRecord(row);
    if (
      typeof payout !== "string" ||
      !/^(0|[1-9][0-9]{0,19})$/u.test(payout) ||
      BigInt(payout) > (1n << 64n) - 1n ||
      !isCount(featureEntries, 4096)
    )
      invalidGeneration();
    return { payout: BigInt(payout), featureEntries };
  });
  await requireGenerationOwner(owner, signal);
  return draws;
}

export function freshSeed() {
  return newGenerationId() + newGenerationId();
}

export function describeSession(draws: readonly Draw[], id: number) {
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
    net += draw.payout - wager;
    path.push(net);
    if (net > high) high = net;
    if (high - net > drawdown) drawdown = high - net;
    if (draw.payout > largest) largest = draw.payout;
    loss = draw.payout < wager ? loss + 1 : 0;
    win = draw.payout > wager ? win + 1 : 0;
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
    total: net + BigInt(draws.length) * wager,
  };
}

export function describeSessions(draws: readonly Draw[], length: number) {
  const ranked = [];
  let total = 0n;
  let ahead = 0;
  let withLargeAward = 0;
  let withFeature = 0;
  for (let start = 0; start < draws.length; start += length) {
    const session = describeSession(
      draws.slice(start, start + length),
      ranked.length + 1,
    );
    ranked.push(session);
    total += session.total;
    if (session.net > 0n) ahead += 1;
    if (session.largest >= largeAward) withLargeAward += 1;
    if (session.featureRounds) withFeature += 1;
  }
  ranked.sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.id - b.id));
  return { ranked, total, ahead, withLargeAward, withFeature };
}

export function checkpoints(draws: readonly Draw[], sizes: readonly number[]) {
  let rounds = 0;
  let total = 0n;
  let sumOfSquares = 0n;
  let largeAwards = 0;
  return sizes.map((size) => {
    for (const { payout } of draws.slice(rounds, size)) {
      rounds += 1;
      total += payout;
      sumOfSquares += payout * payout;
      if (payout >= largeAward) largeAwards += 1;
    }
    const mean = Number(total) / rounds / Number(wager);
    // Keep the difference exact before converting to wager units. Close
    // awards near the amount limit can round to the same floating point value.
    const varianceNumerator = BigInt(rounds) * sumOfSquares - total * total;
    const standardError =
      rounds > 1
        ? Math.sqrt(Number(varianceNumerator) / (rounds ** 2 * (rounds - 1))) /
          Number(wager)
        : null;
    const halfWidth = standardError ? 1.96 * standardError : null;
    return { rounds, mean, standardError, halfWidth, largeAwards };
  });
}
