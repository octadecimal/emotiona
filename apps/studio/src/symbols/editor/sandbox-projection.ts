import { formatFraction } from "../index";
import type { SymbolModel, SymbolQuota, SymbolRunSpec } from "../index";
import { exactOrder, provesEveryGridPays } from "./authoring";
import { payoutValue } from "./projection";
import type {
  SymbolEditorForecast,
  SymbolEditorPlan,
  SymbolEditorProjection,
  SymbolEditorWin,
} from "./projection";

const samples = 4096;
const exactStates = 20000;

function keyFor(award: number, stakes: number) {
  return formatFraction({
    numerator: BigInt(award),
    denominator: BigInt(stakes * 100),
  });
}

function choose(total: number, take: number) {
  let result = 1n;
  for (let i = 1; i <= take; i++)
    result = (result * BigInt(total - i + 1)) / BigInt(i);
  return result;
}

/** Build one evaluator for a complete grid, with optional detail for the preview. */
function evaluator(model: SymbolModel) {
  const symbols = [...model.symbols].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const { columns, rows, rules } = model;
  const cells = columns * rows;
  const tables = symbols.map(({ tiers }) =>
    Array.from({ length: cells + 1 }, (_, count) => {
      let award = 0;
      for (const tier of tiers) {
        if (tier.count > count) break;
        award = tier.award;
      }
      return award;
    }),
  );
  const paths =
    rules.mode === "lines"
      ? rules.paths.map((path) =>
          path.map((row, column) => row * columns + column),
        )
      : [];
  const stakes = paths.length || 1;
  const counts = symbols.map(() => 0);

  function anyAward(values: readonly number[]) {
    return values.reduce(
      (sum, count, symbol) => sum + (tables[symbol]?.[count] ?? 0),
      0,
    );
  }

  interface End {
    readonly symbol: number;
    readonly length: number;
    readonly award: number;
    readonly right: boolean;
  }

  function end(
    grid: readonly number[],
    path: readonly number[],
    right: boolean,
  ): End {
    const start = right ? path.length - 1 : 0;
    const symbol = grid[path[start] ?? 0] ?? 0;
    let length = 1;
    while (
      length < path.length &&
      grid[path[start + length * (right ? -1 : 1)] ?? 0] === symbol
    )
      length++;
    return { symbol, length, right, award: tables[symbol]?.[length] ?? 0 };
  }

  function evaluate(grid: readonly number[], wins?: SymbolEditorWin[]) {
    if (rules.mode === "any") {
      counts.fill(0);
      for (const index of grid) counts[index] = (counts[index] ?? 0) + 1;
      if (wins)
        counts.forEach((count, index) => {
          const award = tables[index]?.[count] ?? 0;
          if (award)
            wins.push({
              label: `${symbols[index]?.name ?? ""} · ${count} matches`,
              award,
              cells: grid.flatMap((value, cell) =>
                value === index ? [cell] : [],
              ),
            });
        });
      return anyAward(counts);
    }

    let total = 0;
    paths.forEach((path, index) => {
      const left = rules.direction !== "right" ? end(grid, path, false) : null;
      const right = rules.direction !== "left" ? end(grid, path, true) : null;
      const winner =
        !left?.award ||
        (right?.award &&
          (right.length > left.length ||
            (right.length === left.length && right.award > left.award)))
          ? right
          : left;
      if (!winner?.award) return;
      total += winner.award;
      wins?.push({
        label: `Line ${index + 1} · ${symbols[winner.symbol]?.name ?? ""} · ${winner.length} from ${winner.right ? "right" : "left"}`,
        award: winner.award,
        cells: winner.right
          ? path.slice(-winner.length).reverse()
          : path.slice(0, winner.length),
      });
    });
    return total;
  }
  return { symbols, cells, stakes, evaluate, anyAward };
}

function sandboxForecast(model: SymbolModel): SymbolEditorForecast {
  const { symbols, cells, stakes, evaluate, anyAward } = evaluator(model);
  const weights = symbols.map(({ weight }) => weight);
  const allWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const any = model.rules.mode === "any";
  const everyGridPays = provesEveryGridPays(model);
  const exact = any
    ? choose(cells + symbols.length - 1, symbols.length - 1) <=
      BigInt(exactStates)
    : symbols.length ** cells <= exactStates;
  const grid = Array.from({ length: cells }, () => 0);
  const masses = new Map<number, bigint>([[0, 0n]]);
  const record = (award: number, mass: bigint) =>
    masses.set(award, (masses.get(award) ?? 0n) + mass);
  const wholeMass = exact
    ? BigInt(allWeight) ** BigInt(cells)
    : BigInt(samples);
  if (exact && any) {
    const counts = symbols.map(() => 0);
    const powers = weights.map((weight) =>
      Array.from(
        { length: cells + 1 },
        (_, exponent) => BigInt(weight) ** BigInt(exponent),
      ),
    );
    function enumerate(index: number, remaining: number, mass: bigint) {
      const row = powers[index];
      if (!row) return;
      if (index === symbols.length - 1) {
        counts[index] = remaining;
        record(anyAward(counts), mass * (row[remaining] ?? 0n));
        return;
      }
      for (let count = 0; count <= remaining; count++) {
        counts[index] = count;
        enumerate(
          index + 1,
          remaining - count,
          mass * choose(remaining, count) * (row[count] ?? 0n),
        );
      }
    }
    enumerate(0, cells, 1n);
  } else if (exact) {
    function enumerate(cell: number, mass: bigint) {
      if (cell === cells) {
        record(evaluate(grid), mass);
        return;
      }
      weights.forEach((weight, index) => {
        grid[cell] = index;
        enumerate(cell + 1, mass * BigInt(weight));
      });
    }
    enumerate(0, 1n);
  } else {
    let word = 0x4ca0b426;
    const cumulative = weights.map((_weight, index) =>
      weights.slice(0, index + 1).reduce((sum, weight) => sum + weight, 0),
    );
    for (let sample = 0; sample < samples; sample++) {
      for (let cell = 0; cell < cells; cell++) {
        // Fixture-only xorshift32 stream. Keep the words stable across weight edits.
        word ^= word << 13;
        word ^= word >>> 17;
        word ^= word << 5;
        const ticket = ((word >>> 0) / 2 ** 32) * allWeight;
        grid[cell] = cumulative.findIndex((limit) => ticket < limit);
      }
      record(evaluate(grid), 1n);
    }
  }
  let totalAward = 0n;
  let hitMass = 0n;
  const present = new Set<string>();
  const odds = [...masses]
    .sort(([a], [b]) => a - b)
    .map(([award, mass]) => {
      const key = keyFor(award, stakes);
      totalAward += BigInt(award) * mass;
      if (award) hitMass += mass;
      if (mass) present.add(key);
      return {
        key,
        probability: Number(mass) / Number(wholeMass),
        sparse: !exact && mass > 0n && mass < 30n,
      };
    });

  const example = grid.map((_value, index) => {
    if (any)
      return index < Math.min(cells, symbols[0]?.tiers[0]?.count ?? 5)
        ? 0
        : index % symbols.length;
    const row = Math.floor(index / model.columns);
    return row === 0 ? 0 : (index + row) % symbols.length;
  });
  const wins: SymbolEditorWin[] = [];
  const exampleAward = evaluate(example, wins);

  return {
    method: exact
      ? "Exact sandbox enumeration"
      : "Provisional sample · 4,096 whole grids",
    uncertainty: exact
      ? "This sandbox enumerated all states for these payout odds."
      : "Illustrative odds. Rare payouts can be missed and counts below 30 are sparse.",
    candidateRtpLabel: exact ? "Exact candidate RTP" : "Sampled candidate RTP",
    candidateRtp: Number(totalAward) / Number(wholeMass) / stakes,
    hitRate: (100 * Number(hitMass)) / Number(wholeMass),
    everyGridPays,
    odds,
    support: (key) =>
      present.has(key)
        ? "supported"
        : exact || (key === "0/1" && everyGridPays)
          ? "impossible"
          : "unseen",
    example: {
      cells: example.map((index) => symbols[index]?.id ?? ""),
      key: keyFor(exampleAward, stakes),
      wins,
    },
  };
}

function roundedAllocations(
  spec: SymbolRunSpec,
  forecast: SymbolEditorForecast,
  hits: number,
) {
  const paid = forecast.odds
    .filter(({ probability, key }) => probability > 0 && key !== "0/1")
    .map((entry) => ({ ...entry, value: payoutValue(entry.key) }));
  const mean = (spec.poolSize * spec.rtpMicros) / 100_000_000 / hits;
  const first = paid[0];
  const last = paid.at(-1);
  if (!first || !last) return null;
  if (
    (mean < first.value || mean > last.value) &&
    Math.abs(
      (Math.max(first.value, Math.min(mean, last.value)) * hits * 100) /
        spec.poolSize -
        spec.rtpMicros / 1_000_000,
    ) > 0.1
  )
    return null;
  const upper = paid.find(({ value }) => value >= mean) ?? last;
  const lower = paid.filter(({ value }) => value <= mean).at(-1) ?? first;
  const split =
    upper.value === lower.value
      ? 0
      : (mean - lower.value) / (upper.value - lower.value);

  const side = (entries: typeof paid) => {
    const total = entries.reduce((sum, entry) => sum + entry.probability, 0);
    const masses = new Map(
      entries.map(({ key, probability }) => [key, probability / total]),
    );
    return {
      masses,
      mean: entries.reduce(
        (sum, entry) => sum + entry.value * (masses.get(entry.key) ?? 0),
        0,
      ),
      total,
    };
  };
  const below = side(paid.filter(({ value }) => value < mean));
  const above = side(paid.filter(({ value }) => value > mean));
  const mix =
    below.total && above.total
      ? (mean - below.mean) / (above.mean - below.mean)
      : 0;
  const entries = paid.map(({ key, value }) => {
    const low =
      (key === lower.key ? 1 - split : 0) + (key === upper.key ? split : 0);
    const high =
      below.total && above.total
        ? (below.masses.get(key) ?? 0) * (1 - mix) +
          (above.masses.get(key) ?? 0) * mix
        : low;
    const share =
      spec.volatility === "low"
        ? low
        : spec.volatility === "high"
          ? high
          : (low + high) / 2;
    const count = Math.floor(share * hits);
    return { key, value, count, remainder: share * hits - count };
  });
  const leftover = hits - entries.reduce((sum, entry) => sum + entry.count, 0);
  entries
    .sort((a, b) => b.remainder - a.remainder || a.value - b.value)
    .slice(0, leftover)
    .forEach((entry) => entry.count++);
  return entries;
}

function sandboxPlan(
  spec: SymbolRunSpec,
  forecast: SymbolEditorForecast,
): SymbolEditorPlan {
  const label = "Illustrative sandbox plan · projected from the displayed odds";
  const blank = (issue: string): SymbolEditorPlan => ({
    label,
    issue,
    counts: [],
    projectedRtp: null,
    projectedHits: null,
    projectedSigma: null,
    estimatedDraws: "0",
    limitingKey: "0/1",
  });
  const hits = Math.floor(
    (spec.poolSize * spec.hitMicros + 50_000_000) / 100_000_000,
  );
  const losses = spec.poolSize - hits;
  if (losses && forecast.support("0/1") !== "supported")
    return blank(
      forecast.everyGridPays
        ? "Losses are impossible. Increase target hits to 100% or revise the awards."
        : "Losses are unseen in this sample. Revise targets or the symbol table.",
    );
  if (!hits && spec.rtpMicros)
    return blank("Zero planned hits require a zero RTP target.");

  const allocation = hits ? roundedAllocations(spec, forecast, hits) : [];
  if (!allocation)
    return blank(
      forecast.method.startsWith("Exact")
        ? "The target return is outside the possible range at this hit count."
        : "This sample provides insufficient payout support for the target. Revise targets or the symbol table.",
    );
  const fitted = new Map(allocation.map(({ key, count }) => [key, count]));
  fitted.set("0/1", losses);
  const quotas: readonly SymbolQuota[] =
    spec.quotas.mode === "explicit"
      ? spec.quotas.counts
      : forecast.odds.map(({ key }) => ({ key, count: fitted.get(key) ?? 0 }));
  const probabilities = new Map(
    forecast.odds.map(({ key, probability }) => [key, probability]),
  );
  let returned = 0;
  let hitCount = 0;
  let squared = 0;
  let draws = 0;
  let limitingKey = "0/1";
  for (const { key, count } of quotas) {
    if (!count) continue;
    const probability = probabilities.get(key) ?? 0;
    if (!probability) return blank(`${key} has no positive odds evidence.`);
    const amount = payoutValue(key);
    const supply = count / probability;
    returned += amount * count;
    squared += amount ** 2 * count;
    if (amount) hitCount += count;
    if (
      supply > draws ||
      (supply === draws && exactOrder(key, limitingKey) < 0)
    ) {
      draws = supply;
      limitingKey = key;
    }
  }
  const mean = returned / spec.poolSize;
  return {
    label,
    counts: quotas,
    projectedRtp: 100 * mean,
    projectedHits: (100 * hitCount) / spec.poolSize,
    projectedSigma: Math.sqrt(Math.max(0, squared / spec.poolSize - mean ** 2)),
    estimatedDraws: BigInt(Math.ceil(draws)).toString(),
    limitingKey,
  };
}

export const sandboxProjection: SymbolEditorProjection = {
  forecast: (request) => sandboxForecast(request.model),
  plan: sandboxPlan,
};
