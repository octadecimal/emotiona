import { freeSpinsVersion } from "../round-contract/free-spins";
import { resolveLines } from "../round-contract/resolution";
import { readSeededRound } from "../round-contract/seeded";
import type { ExpectedRoundExecution } from "../round-contract/seeded";
import { array, ensure, object } from "../round-contract/wire";
import { reportUnauthenticated } from "../auth/client";
import type { TargetRound } from "./round-partitions";

const maxSeeds = 32;

export function isFreeSpinsAuthoring(authoring: string) {
  const draft: unknown = JSON.parse(authoring);
  return (
    typeof draft === "object" &&
    draft !== null &&
    "evaluatorVersion" in draft &&
    draft.evaluatorVersion === freeSpinsVersion
  );
}

export function seedHex(value: unknown) {
  return array(
    value,
    (byte) => {
      ensure(
        typeof byte === "number" &&
          Number.isInteger(byte) &&
          byte >= 0 &&
          byte <= 255,
        "Invalid seed byte.",
      );
      return byte.toString(16).padStart(2, "0");
    },
    32,
  ).join("");
}

export function targetSeeds(value: string) {
  const inputs = value.trim().split(/[\s,]+/u);
  ensure(inputs.length <= maxSeeds, "Enter at most 32 seeds.");
  const seeds = inputs.map((input) => {
    if (/^[0-9a-f]{64}$/iu.test(input)) return input.toLowerCase();
    ensure(
      /^\d{1,10}$/u.test(input) && BigInt(input) <= 0xffff_ffffn,
      "Enter decimal seeds from 0 to 4294967295 or 64-digit hexadecimal seeds.",
    );
    return BigInt(input).toString(16).padStart(64, "0");
  });
  return [...new Set(seeds)];
}

export async function readTargetRound(
  value: unknown,
  expected?: ExpectedRoundExecution,
) {
  const { events, maximumReturn } = readSeededRound(value, expected);
  const wire = object(
    value,
    `version streamVersion evaluatorVersion snapshotId seed wager rules total events${maximumReturn ? " maximumReturn" : ""}`,
  );
  ensure(
    wire.evaluatorVersion === freeSpinsVersion,
    "Targets needs evaluator 5 evidence.",
  );
  const seed = seedHex(wire.seed);

  let base = 0n;
  let bonus = 0n;
  let visits = 0;
  let extensions = 0;
  let candidates: Extract<
    (typeof events)[number]["payload"],
    { kind: "win-rules-evaluated" }
  >["candidates"] = [];
  let wins: string[] = [];
  const spins: string[] = [];
  const tags = new Set<string>();
  for (const { payload, modePath, delta } of events) {
    switch (payload.kind) {
      case "feature-entered":
        visits += 1;
        break;
      case "variable-set":
        if (
          payload.scope === "feature" &&
          payload.id === "spins-remaining" &&
          payload.value.type === "counter" &&
          payload.previous?.type === "counter" &&
          payload.value.value > payload.previous.value
        )
          extensions += 1;
        break;
      case "win-rules-evaluated":
        if (wins.length > 0) spins.push(wins.join(" + "));
        wins = [];
        candidates = payload.candidates;
        break;
      case "award-applied": {
        if (delta === 0n) break;
        const win = candidates.find(({ id }) => id === payload.id);
        ensure(win, "Missing credited win pattern.");
        const inFeature = modePath.length > 1;
        if (inFeature) bonus += delta;
        else base += delta;
        tags.add("Symbol · " + win.symbolId);
        tags.add("Rule · " + win.ruleId);
        const positions = win.positions
          .map(([reel, row]) => `${reel + 1}.${row + 1}`)
          .join(" ");
        wins.push(
          `${inFeature ? "Free Spins" : "Base"} · ${win.ruleId} · ${win.symbolId} (${positions})`,
        );
        break;
      }
    }
  }
  if (wins.length > 0) spins.push(wins.join(" + "));
  ensure(
    base + bonus === events.at(-1)?.runningTotal,
    "Round attribution does not conserve awards.",
  );
  const patternLabel = spins.join(" → ") || "No credited wins";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(patternLabel),
  );
  const round: TargetRound = {
    seed,
    base,
    bonus,
    visits,
    extensions,
    pattern: seedHex(Array.from(new Uint8Array(digest))),
    patternLabel,
    tags: [...tags].sort(),
  };
  return { round, snapshotId: wire.snapshotId, maximumReturn };
}

export async function loadRoundEvidence(
  authoring: string,
  seeds: readonly string[],
  cap: bigint | null,
  stepLimit: number,
  signal: AbortSignal,
  expected?: { snapshotId: string; payouts: ReadonlyMap<string, bigint> },
) {
  const rounds: TargetRound[] = [];
  const interrupted: string[] = [];
  const oversized: string[] = [];
  const excluded: { seed: string; rawAward: bigint }[] = [];
  const draft: unknown = JSON.parse(authoring);
  const rules = { cap: cap?.toString() ?? null, stepLimit };
  const { mathHash, maximumReturnPolicy } = await resolveLines(authoring);
  const execution = { cap, stepLimit, policy: maximumReturnPolicy };
  for (const seed of seeds) {
    const bytes = Array.from({ length: 32 }, (_, index) =>
      Number.parseInt(seed.slice(index * 2, index * 2 + 2), 16),
    );
    const response = await fetch("/api/studio/seeded-round", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draft, seed: bytes, rules }),
      signal,
    });
    if (response.status === 401 && !signal.aborted) reportUnauthenticated();
    if (!response.ok) {
      const problem: unknown = await response.json().catch(() => null);
      const code =
        typeof problem === "object" &&
        problem !== null &&
        "error" in problem &&
        typeof problem.error === "object" &&
        problem.error !== null &&
        "code" in problem.error
          ? problem.error.code
          : undefined;
      if (response.status === 422 && code === "round_step_limit") {
        interrupted.push(seed);
        continue;
      }
      if (response.status === 500 && code === "response_too_large") {
        oversized.push(seed);
        continue;
      }
      throw new Error(
        "Could not replay these seeds with the current game and execution rules.",
      );
    }
    const evidence = await readTargetRound(await response.json(), execution);
    if (expected && evidence.snapshotId !== expected.snapshotId)
      throw new Error("The selected generation run uses different game math.");
    ensure(
      evidence.snapshotId === mathHash && evidence.round.seed === seed,
      "Round evidence does not match the request.",
    );
    if (evidence.maximumReturn?.poolEligible === false) {
      ensure(
        !expected,
        "A retained seed is excluded by the maximum return policy.",
      );
      excluded.push({ seed, rawAward: evidence.maximumReturn.rawAward });
      continue;
    }
    if (
      expected &&
      evidence.round.base + evidence.round.bonus !== expected.payouts.get(seed)
    )
      throw new Error(
        "A replay payout differs from the selected generation result.",
      );
    rounds.push(evidence.round);
  }
  return { rounds, interrupted, oversized, excluded, stepLimit };
}
