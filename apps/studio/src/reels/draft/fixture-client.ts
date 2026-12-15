import exchanges from "../../../../../docs/reel-strips/v3/examples.json";
import { formatFraction, fraction } from "../../symbols/exact";
import { SymbolContractError } from "../../symbols/errors";
import { forecastIdentityInput, planIdentityInput } from "./identity";
import {
  countAwards,
  returnKey,
  scoreReels,
  stakeCount,
  totalAward,
} from "./score-reels";
import type { AwardComponent } from "./score-reels";
import {
  readReelForecast,
  readReelForecastRequest,
  readReelPlan,
  readReelRunSpec,
} from "./wire";
import type {
  ReelClient,
  ReelForecast,
  ReelForecastRequest,
  ReelRunSpec,
} from "./wire";

function exchange(name: string) {
  const entry = exchanges.find((candidate) => candidate.name === name);
  if (!entry || entry.response.status !== 200 || !("body" in entry.request))
    throw new Error("Missing reel fixture " + name);
  return entry;
}

const starter = exchange("starter-plan");
const starterSpec = readReelRunSpec(starter.request.body);
const starterPlan = readReelPlan(starter.response.body, starterSpec);

function forecastExchange(name: string) {
  const { request, response } = exchange(name);
  const model = readReelForecastRequest(
    "body" in request ? request.body : null,
  );
  return [model, readReelForecast(response.body, model)] as const;
}

const [referenceRequest, referenceForecast] = forecastExchange("lines-aabb");
const [sampledRequest, sampledForecast] = forecastExchange(
  "sampled-any-exact-marginal",
);

function withSettings(request: ReelForecastRequest): ReelRunSpec {
  return { ...starterSpec, ...request };
}

export const reelScenarios = {
  starter: {
    label: "5×3 Lines starter",
    spec: starterSpec,
    forecast: starterPlan.forecast,
  },
  reference: {
    label: "3×2 Lines reference",
    spec: withSettings(referenceRequest),
    forecast: referenceForecast,
  },
  sampled: {
    label: "6×3 sampled Any Pays",
    spec: withSettings(sampledRequest),
    forecast: sampledForecast,
  },
};

const fixtureForecasts = new Map([
  [
    forecastIdentityInput({
      versions: starterSpec.versions,
      model: starterSpec.model,
    }),
    starterPlan.forecast,
  ],
  ...[
    "lines-aabb",
    "lines-abab",
    "any-aabb",
    "any-abab",
    "sampled-any-exact-marginal",
    "sampled-unseen",
    "sampled-sparse",
    "unreachable-and-all-losing",
  ].map((name) => {
    const [request, forecast] = forecastExchange(name);
    return [forecastIdentityInput(request), forecast] as const;
  }),
]);
const fixturePlans = new Map(
  ["starter-plan", "frozen-variance-original-fit"].flatMap((name) => {
    const { request, response } = exchange(name);
    if (request.path !== "/api/v3/plan" || !("body" in request)) return [];
    const spec = readReelRunSpec(request.body);
    return [
      [planIdentityInput(spec), readReelPlan(response.body, spec)] as const,
    ];
  }),
);

function group(values: readonly (readonly number[])[]) {
  const groups = new Map<string, { values: readonly number[]; mass: bigint }>();
  for (const valuesOfEntry of values) {
    const key = valuesOfEntry.join(",");
    const prior = groups.get(key);
    if (prior) prior.mass++;
    else groups.set(key, { values: valuesOfEntry, mass: 1n });
  }
  return [...groups.values()];
}

function choose(n: number, k: number): number {
  let result = 1;
  for (let part = 1; part <= k; part++)
    result = (result * (n + 1 - part)) / part;
  return result;
}

function countWork(
  request: ReelForecastRequest,
  windows: readonly (readonly unknown[])[],
) {
  if (request.model.rules.mode === "lines") return Infinity;
  const seen = new Set<number>();
  let layer = 1;
  let work = 0;
  for (const [reel, strip] of request.model.strips.entries()) {
    strip.forEach((symbol) => seen.add(symbol));
    const transitions = layer * (windows[reel]?.length ?? 0);
    work += 16 * transitions;
    const next = Math.min(
      transitions,
      choose((reel + 1) * request.model.rows + seen.size - 1, seen.size - 1),
    );
    if (next > 250_000 || 128 * (next + layer) > 72 * 1024 ** 2 - 800_000)
      return Infinity;
    layer = next;
  }
  return work + 16 * layer;
}

function pause(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() =>
    signal.throwIfAborted(),
  );
}

async function exactFixture(
  request: ReelForecastRequest,
  signal: AbortSignal,
): Promise<ReelForecast> {
  const { model } = request;
  const { symbols, strips, rows, columns, rules } = model;
  const windows = strips.map((strip) =>
    group(
      strip.map((_, stop) =>
        Array.from(
          { length: rows },
          (_, row) => strip[(stop + row) % strip.length] ?? -1,
        ),
      ),
    ),
  );
  const denominator = strips.reduce(
    (product, strip) => product * BigInt(strip.length),
    1n,
  );
  const leaves = windows.reduce((product, reel) => product * reel.length, 1);
  const evaluation =
    rules.mode === "lines"
      ? rows * columns +
        columns * rules.paths.length * (rules.direction === "both" ? 2 : 1)
      : 2 * rows * columns + 16;
  const groupedWork =
    leaves <= 250_000 ? leaves * (evaluation + columns) : Infinity;
  const convolutionWork = countWork(request, windows);
  const useCounts = convolutionWork <= groupedWork;
  if (Math.min(groupedWork, convolutionWork) > 20_000_000) {
    throw new SymbolContractError(
      "model_limit",
      null,
      "The isolated forecast has no verified sampled result for this edit.",
    );
  }
  let awardMoment = 0n;
  let multi = 0n;
  const seen = new Set<string>();
  const masses = new Map<number, bigint>([[0, 0n]]);
  const record = (awards: readonly AwardComponent[], mass: bigint) => {
    const sum = totalAward(awards);
    awardMoment += BigInt(sum) * mass;
    masses.set(sum, (masses.get(sum) ?? 0n) + mass);
    if (awards.length > 1) multi += mass;
    for (const { symbol, threshold } of awards)
      seen.add(`${symbol}:${threshold}`);
  };

  if (useCounts) {
    const empty = symbols.map(() => 0);
    let layer = [{ values: empty as readonly number[], mass: 1n }];
    for (const reel of windows) {
      const vectors = new Map<
        string,
        { values: readonly number[]; mass: bigint }
      >();
      for (const { values, mass } of reel) {
        const counts = [...empty];
        for (const symbol of values) counts[symbol] = (counts[symbol] ?? 0) + 1;
        const key = counts.join(",");
        const prior = vectors.get(key);
        if (prior) prior.mass += mass;
        else vectors.set(key, { values: counts, mass });
      }
      const next = new Map<
        string,
        { values: readonly number[]; mass: bigint }
      >();
      let work = 0;
      for (const prefix of layer) {
        for (const window of vectors.values()) {
          if (++work % 4096 === 0) await pause(signal);
          const counts = prefix.values.map(
            (count, symbol) => count + (window.values[symbol] ?? 0),
          );
          const key = counts.join(",");
          const mass = prefix.mass * window.mass;
          const prior = next.get(key);
          if (prior) prior.mass += mass;
          else next.set(key, { values: counts, mass });
        }
      }
      layer = [...next.values()];
    }
    for (const { values, mass } of layer)
      record(countAwards(model, values), mass);
  } else {
    const grid: (readonly number[])[] = [];
    const indices = windows.map(() => 0);
    for (let tuple = 0; tuple < leaves; tuple++) {
      if (tuple % 2048 === 0) await pause(signal);
      let mass = 1n;
      for (const [reel, choices] of windows.entries()) {
        const window = choices[indices[reel] ?? 0];
        if (!window) throw new Error("Missing reel window.");
        grid[reel] = window.values;
        mass *= window.mass;
      }
      record(scoreReels(model, grid), mass);
      for (let reel = indices.length - 1; reel >= 0; reel--) {
        const index = (indices[reel] ?? 0) + 1;
        if (index < (windows[reel]?.length ?? 0)) {
          indices[reel] = index;
          break;
        }
        indices[reel] = 0;
      }
    }
  }

  const loss = masses.get(0) ?? 0n;
  const percentage = (numerator: bigint) =>
    formatFraction(fraction(100n * numerator, denominator));
  const stakes = stakeCount(model);
  return {
    versions: request.versions,
    method: "exact",
    algorithm: useCounts ? "counts" : "grouped",
    sampleSize: null,
    denominator: String(denominator),
    entries: [...masses]
      .sort(([a], [b]) => a - b)
      .map(([award, mass]) => ({
        key: returnKey(award, stakes),
        mass: String(mass),
        sparse: false,
      })),
    expectedRtp: formatFraction(
      fraction(awardMoment, denominator * BigInt(stakes)),
    ),
    hitRate: percentage(denominator - loss),
    multiLineHitRate: rules.mode === "lines" ? percentage(multi) : null,
    unreachableTiers: symbols.flatMap(({ id, tiers }, symbol) =>
      tiers
        .filter(({ count }) => !seen.has(`${symbol}:${count}`))
        .map(({ count }) => ({ symbolId: id, count })),
    ),
    everyGridPays: loss === 0n,
  };
}

export const reelFixtureClient: ReelClient = {
  async forecast(request, signal) {
    await pause(signal);
    const known = fixtureForecasts.get(forecastIdentityInput(request));
    return (
      known ?? readReelForecast(await exactFixture(request, signal), request)
    );
  },
  async plan(request, signal) {
    await pause(signal);
    const known = fixturePlans.get(planIdentityInput(request));
    if (known) return known;
    throw new SymbolContractError(
      "model_limit",
      null,
      "No verified fitted plan for this edit in the isolated preview. Enter explicit quotas to inspect their supply.",
    );
  },
};
