import { amount, array, ensure, object } from "./wire";
import {
  activeCells,
  adjacencies,
  candidateLimit,
  isActive,
  readCell,
  readLayout,
  readPatterns,
  topologyKinds,
  topologyWork,
} from "./topology";

export const winRulesVersion = 4;

export const betweenModes = ["sum", "highest", "priority"] as const;
export const stackingModes = ["highest", "additive-bonus", "product"] as const;
export const classicRuleKinds = ["line", "scatter", "count"] as const;
export const ruleKinds = [...classicRuleKinds, ...topologyKinds] as const;
export const directions = ["left-to-right", "right-to-left", "both"] as const;
export const withinModes = ["highest-per-path", "highest", "sum"] as const;
export const multiplierScopes = ["match", "substitution", "grid"] as const;

export function choice<const T extends string>(
  input: unknown,
  values: readonly T[],
): T {
  const value = values.find((value) => value === input);
  ensure(value !== undefined, "Invalid Win Rules option.");
  return value;
}

function ruleId(value: unknown) {
  ensure(
    typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(value),
    "Invalid Win Rules ID.",
  );
  return value;
}

function bool(value: unknown) {
  ensure(typeof value === "boolean", "Expected a Win Rules checkbox value.");
  return value;
}

function integer(value: unknown, minimum: number, maximum: number) {
  ensure(
    typeof value === "number" &&
      Number.isInteger(value) &&
      value >= minimum &&
      value <= maximum,
    "A Win Rules number is outside its allowed range.",
  );
  return value;
}

function byId(a: string, b: string) {
  return a < b ? -1 : Number(a > b);
}

function unique<T>(values: T[], key: (value: T) => string) {
  ensure(
    new Set(values.map(key)).size === values.length,
    "Win Rules need unique IDs, symbols and award counts.",
  );
  return values;
}

type RuleDefinition = {
  readonly symbols: readonly string[];
  readonly lines: readonly { readonly rows: readonly number[] }[];
  readonly awards: readonly {
    readonly symbolId: string;
    readonly count: number;
    readonly amount: string;
  }[];
};

export function readWinRules(
  input: unknown,
  definition: RuleDefinition,
  topology: boolean,
  roundMultiplier = 1,
) {
  const wire = object(
    input,
    topology
      ? "between stack wilds multipliers rules layout"
      : "between stack wilds multipliers rules",
  );
  const layout = topology ? readLayout(wire.layout) : undefined;
  const cells = layout ? activeCells(layout).length : 15;
  const between = choice(wire.between, betweenModes);
  const stack = choice(wire.stack, stackingModes);
  const enabled = new Set(definition.symbols);
  const symbol = (input: unknown) => {
    const id = ruleId(input);
    ensure(
      enabled.has(id),
      "Remove references to disabled symbols in Win Rules first.",
    );
    return id;
  };
  const symbols = (input: unknown) =>
    unique(array(input, symbol), (id) => id).sort(byId);
  const wilds = unique(
    array(wire.wilds, (value) => {
      const entry = object(value, "symbolId excludes ownPay");
      return {
        symbolId: symbol(entry.symbolId),
        excludes: symbols(entry.excludes),
        ownPay: bool(entry.ownPay),
      };
    }),
    (entry) => entry.symbolId,
  ).sort((a, b) => byId(a.symbolId, b.symbolId));
  const multipliers = unique(
    array(wire.multipliers, (value) => {
      const entry = object(value, "symbolId factor scope");
      return {
        symbolId: symbol(entry.symbolId),
        factor: integer(entry.factor, 2, 16),
        scope: choice(entry.scope, multiplierScopes),
      };
    }),
    (entry) => entry.symbolId,
  ).sort((a, b) => byId(a.symbolId, b.symbolId));
  const rules = unique(
    array(wire.rules, (value) => {
      const rawKind =
        typeof value === "object" && value !== null && "kind" in value
          ? value.kind
          : undefined;
      const geometry = !topology
        ? ""
        : rawKind === "cluster"
          ? " adjacency"
          : rawKind === "pattern"
            ? " patterns"
            : "";
      const entry = object(
        value,
        "id kind direction minimum priority exclusive overlap within symbols awards" +
          geometry,
      );
      const kind = choice(entry.kind, topology ? ruleKinds : classicRuleKinds);
      const limit = kind === "line" || kind === "ways" ? 5 : cells;
      const minimum = integer(entry.minimum, 1, limit);
      const rule = {
        id: ruleId(entry.id),
        kind,
        direction: choice(entry.direction, directions),
        minimum,
        priority: integer(entry.priority, 0, 65535),
        exclusive: bool(entry.exclusive),
        overlap: bool(entry.overlap),
        within: choice(entry.within, withinModes),
        symbols: symbols(entry.symbols),
        awards: unique(
          array(entry.awards, (value) => {
            const award = object(value, "count amount");
            const payout = amount(award.amount);
            ensure(payout > 0n, "Enter a positive grid award.");
            return {
              count: integer(award.count, minimum, limit),
              amount: payout.toString(),
            };
          }),
          ({ count }) => String(count),
        ).sort((a, b) => a.count - b.count),
      };
      ensure(
        kind === "line"
          ? rule.awards.length === 0
          : rule.symbols.length > 0 &&
              (kind === "ways" || rule.direction === "left-to-right") &&
              rule.awards.length > 0,
        "Grid rules need qualifying symbols and awards. Line rules use the paytable.",
      );
      ensure(
        (kind === "pattern") === (entry.patterns !== undefined) &&
          (kind === "cluster") === (entry.adjacency !== undefined),
        "Patterns need geometry and clusters need explicit adjacency.",
      );
      if (layout && kind === "line")
        ensure(
          definition.lines.every(({ rows }) =>
            rows.every((row, reel) => isActive(layout, [reel, row])),
          ),
          "Enabled paylines must use active cells.",
        );
      return {
        ...rule,
        ...(kind === "cluster" && {
          adjacency: choice(entry.adjacency, adjacencies),
        }),
        ...(kind === "pattern" &&
          layout && {
            patterns: readPatterns(entry.patterns, layout, rule.awards),
          }),
      };
    }),
    (rule) => rule.id,
  ).sort((a, b) => b.priority - a.priority || byId(a.id, b.id));
  ensure(
    rules.length >= 1 && rules.length <= 8,
    "Configure one to eight win rules.",
  );
  const factor = (grid: boolean) =>
    BigInt(
      Math.max(
        1,
        ...multipliers
          .filter(({ scope }) => !grid || scope === "grid")
          .map(({ factor }) => factor),
      ),
    );
  const gridFactor = factor(true);
  const matchFactor = factor(false);
  const scale = (count: bigint) =>
    stack === "highest"
      ? matchFactor
      : stack === "product"
        ? matchFactor ** count * gridFactor ** (BigInt(cells) - count)
        : 1n +
          count * (matchFactor - 1n) +
          (BigInt(cells) - count) * (gridFactor - 1n);
  let work = 0;
  for (const rule of rules) {
    const awards =
      rule.kind === "line"
        ? definition.awards.filter(
            ({ symbolId, count }) =>
              count >= rule.minimum &&
              (rule.symbols.length === 0 || rule.symbols.includes(symbolId)),
          )
        : rule.awards;
    work +=
      layout &&
      (rule.kind === "ways" ||
        rule.kind === "pattern" ||
        rule.kind === "cluster")
        ? topologyWork(layout, rule)
        : awards.length *
          (rule.kind === "line"
            ? definition.lines.length * (rule.direction === "both" ? 2 : 1)
            : rule.symbols.length);
    for (const award of awards)
      amount(
        (
          BigInt(award.amount) *
          scale(BigInt(award.count)) *
          BigInt(roundMultiplier)
        ).toString(),
      );
  }
  ensure(work <= candidateLimit, "Win Rules exceed the 4000 candidate limit.");
  return {
    between,
    stack,
    wilds,
    multipliers,
    rules,
    ...(layout && { layout }),
  };
}

export type WinRules = ReturnType<typeof readWinRules>;
export const classicWinRules: WinRules = {
  between: "sum",
  stack: "highest",
  wilds: [],
  multipliers: [],
  rules: [
    {
      id: "rule-1",
      kind: "line",
      direction: "left-to-right",
      minimum: 1,
      priority: 0,
      exclusive: false,
      overlap: true,
      within: "highest-per-path",
      symbols: [],
      awards: [],
    },
  ],
};

export const readWinPosition = readCell;

const dispositions = [
  "accepted",
  "duplicate",
  "stable-tie",
  "lower-award",
  "exclusive",
  "overlap",
  "other-rule",
] as const;

export function readWinCandidates(input: unknown) {
  ensure(
    Array.isArray(input) && input.length <= candidateLimit,
    "Invalid Win Rules trace.",
  );
  return unique(
    array(input, (value) => {
      const entry = object(
        value,
        "id ruleId lineId symbolId positions base bonuses multiplier amount disposition",
      );
      const positions = unique(
        array(entry.positions, readWinPosition),
        (position) => position.join(),
      );
      ensure(
        positions.length > 0 && positions.length <= 15,
        "Invalid win positions.",
      );
      const base = amount(entry.base);
      const multiplier = amount(entry.multiplier);
      const payout = amount(entry.amount);
      ensure(
        base > 0n && multiplier >= 1n && base * multiplier === payout,
        "Invalid multiplied award.",
      );
      const bonuses = unique(
        array(entry.bonuses, (value) => {
          const bonus = object(value, "position factor");
          return {
            position: readWinPosition(bonus.position),
            factor: integer(bonus.factor, 2, 16),
          };
        }),
        ({ position }) => position.join(),
      );
      return {
        id: ruleId(entry.id),
        ruleId: ruleId(entry.ruleId),
        lineId: entry.lineId === null ? null : ruleId(entry.lineId),
        symbolId: ruleId(entry.symbolId),
        positions,
        base,
        bonuses,
        multiplier,
        amount: payout,
        disposition: choice(entry.disposition, dispositions),
      };
    }),
    ({ id }) => id,
  );
}

export type WinCandidate = ReturnType<typeof readWinCandidates>[number];

export const dispositionLabel = {
  accepted: "Paid",
  duplicate: "Same match in both directions",
  "stable-tie": "Equal award, stable tie-break",
  "lower-award": "Lower award",
  exclusive: "Excluded by another rule",
  overlap: "Shares positions with a higher-ranked win",
  "other-rule": "Another rule won round resolution",
} satisfies Record<WinCandidate["disposition"], string>;
