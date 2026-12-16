import { awardUnits } from "../round-contract/resolution-exact";
import { tiers } from "./lines-draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";

const unitsPerWager = 1_000_000n;
const maxUnits = (1n << 64n) - 1n;
export const defaultIncrement = "0.1";
export const payPolicies = [
  "Auto",
  "Locked",
  "Bounded",
  "Preferred",
  "Disabled",
] as const;
export type PayPolicy = (typeof payPolicies)[number];
export const progressions = ["Gentle", "Standard", "Steep"] as const;
export type Progression = (typeof progressions)[number];

interface PayCell {
  readonly symbolId: string;
  readonly count: number;
}

interface PayRule extends PayCell {
  readonly policy: PayPolicy;
  readonly increment?: string;
  readonly min?: string;
  readonly max?: string;
  readonly target?: string;
  readonly ratio?: string;
  readonly previous?: string;
}

export interface PaytableSettings {
  readonly increment: string;
  readonly rules: readonly PayRule[];
}

const defaultSettings: PaytableSettings = {
  increment: defaultIncrement,
  rules: [],
};

function units(text: string) {
  const value = BigInt(awardUnits([text.trim()], "exact"));
  if (value <= 0n) throw new Error("Value must be positive.");
  return value;
}

function readUnits(input: unknown, label: string) {
  if (typeof input === "string") {
    try {
      return units(input);
    } catch {
      // Use the field name in the validation message.
    }
  }
  throw new Error(
    `${label} must be positive and exactly representable in 0.000001 units.`,
  );
}

export function multiplier(value: bigint) {
  const fraction = (value % unitsPerWager)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/u, "");
  return fraction
    ? `${value / unitsPerWager}.${fraction}`
    : String(value / unitsPerWager);
}

function sameCell(left: PayCell, right: PayCell) {
  return left.symbolId === right.symbolId && left.count === right.count;
}

export function readPayCell(draft: LinesDraft, cell: PayCell) {
  const amount = draft.awards.find((award) =>
    sameCell(award, cell),
  )?.multiplier;
  const settings = draft.paytable ?? defaultSettings;
  const rule = settings.rules.find((item) => sameCell(item, cell));
  const current = amount ?? rule?.previous;
  // Existing drafts can contain fine-grid awards before increments were authored.
  const inherited =
    current &&
    !draft.paytable &&
    units(current) % units(defaultIncrement) !== 0n
      ? "0.000001"
      : settings.increment;
  return {
    amount,
    rule,
    policy: rule?.policy ?? (amount ? "Auto" : "Disabled"),
    increment: rule?.increment ?? inherited,
  } as const;
}

function settingsForEdit(draft: LinesDraft): PaytableSettings {
  if (draft.paytable) return draft.paytable;
  const rules: PayRule[] = draft.awards.flatMap((award) => {
    const { increment } = readPayCell(draft, award);
    return increment === defaultIncrement
      ? []
      : [
          {
            symbolId: award.symbolId,
            count: award.count,
            policy: "Auto",
            increment,
          },
        ];
  });
  return { increment: defaultIncrement, rules };
}

function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Invalid paytable settings.");
  return input as Record<string, unknown>;
}

function lowest(left: bigint, right: bigint) {
  return left < right ? left : right;
}

function highest(left: bigint, right: bigint) {
  return left > right ? left : right;
}

function floor(value: bigint, step: bigint) {
  return (value / step) * step;
}

function ceil(value: bigint, step: bigint) {
  return floor(value + step - 1n, step);
}

function commonIncrement(left: bigint, right: bigint) {
  let a = left;
  let b = right;
  while (b !== 0n) [a, b] = [b, a % b];
  return (left / a) * right;
}

function requireMultiple(amount: bigint, step: bigint, label: string) {
  if (amount % step !== 0n)
    throw new Error(`${label} must be a multiple of ${multiplier(step)}×.`);
}

export function decodePaytable(
  input: unknown,
  draft: LinesDraft,
): PaytableSettings {
  const wire = object(input);
  const increment = multiplier(readUnits(wire.increment, "Default increment"));
  if (!Array.isArray(wire.rules) || wire.rules.length > 640)
    throw new Error("Invalid paytable rules.");
  const seen = new Set<string>();
  const amounts = new Map(
    draft.awards.map((award) => [payKey(award), award.multiplier]),
  );
  const rules = Array.from(wire.rules, (input): PayRule => {
    const cell = object(input);
    const { symbolId, count } = cell;
    const policy = payPolicies.find((option) => option === cell.policy);
    if (
      typeof symbolId !== "string" ||
      !draft.symbols.some(
        (symbol) => symbol.id === symbolId && symbol.enabled,
      ) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 5 ||
      !policy
    )
      throw new Error("Invalid paytable cell.");
    const key = payKey({ symbolId, count });
    if (seen.has(key)) throw new Error("Duplicate paytable cell.");
    seen.add(key);

    const step =
      cell.increment === undefined
        ? units(increment)
        : readUnits(cell.increment, "Cell increment");
    const amount = amounts.get(key);
    if ((policy === "Disabled") !== (amount === undefined))
      throw new Error("The award and its paytable policy disagree.");
    const value = amount === undefined ? undefined : units(amount);
    if (value !== undefined) requireMultiple(value, step, "Award");
    const rule = {
      symbolId,
      count,
      policy,
      ...(cell.increment === undefined ? {} : { increment: multiplier(step) }),
    };
    if (policy === "Bounded") {
      const min = readUnits(cell.min, "Minimum");
      const max = readUnits(cell.max, "Maximum");
      if (value === undefined || value < min || value > max)
        throw new Error("The award must be within its bounds.");
      return { ...rule, min: multiplier(min), max: multiplier(max) };
    }
    if (policy === "Preferred") {
      if ((cell.target === undefined) === (cell.ratio === undefined))
        throw new Error("Enter a preferred award or a preferred ratio.");
      if (cell.target === undefined)
        return {
          ...rule,
          ratio: multiplier(readUnits(cell.ratio, "Preferred ratio")),
        };
      const target = readUnits(cell.target, "Preferred award");
      requireMultiple(target, step, "Preferred award");
      return { ...rule, target: multiplier(target) };
    }
    if (policy === "Disabled" && cell.previous !== undefined)
      return {
        ...rule,
        previous: multiplier(readUnits(cell.previous, "Previous award")),
      };
    return rule;
  });
  for (const [key, amount] of amounts) {
    if (!seen.has(key))
      requireMultiple(units(amount), units(increment), "Award");
  }
  return { increment, rules };
}

export function payKey({ symbolId, count }: PayCell) {
  return `${symbolId}:${count}`;
}

export function setDefaultIncrement(
  draft: LinesDraft,
  input: string,
): LinesDraft {
  const settings = settingsForEdit(draft);
  const increment = multiplier(readUnits(input, "Default increment"));
  if (increment === settings.increment) return draft;
  const paytable = decodePaytable({ ...settings, increment }, draft);
  return { ...draft, paytable };
}

interface PayEdit {
  readonly policy: PayPolicy;
  readonly increment: string;
  readonly amount: string;
  readonly min: string;
  readonly max: string;
  readonly preference: "amount" | "ratio";
}

export function editPay(
  draft: LinesDraft,
  cell: PayCell,
  input: PayEdit,
): LinesDraft {
  const current = readPayCell(draft, cell);
  const settings = settingsForEdit(draft);
  const override = input.increment.trim()
    ? readUnits(input.increment, "Cell increment")
    : undefined;
  const step = override ?? units(settings.increment);
  const previous = current.amount ?? current.rule?.previous;
  const rule: PayRule = {
    ...cell,
    policy: input.policy,
    ...(override === undefined ? {} : { increment: multiplier(override) }),
  };
  let amount = previous === undefined ? step : units(previous);
  let updatedRule = rule;
  switch (input.policy) {
    case "Locked":
      amount = readUnits(input.amount, "Award");
      break;
    case "Bounded": {
      const min = readUnits(input.min, "Minimum");
      const max = readUnits(input.max, "Maximum");
      const lower = ceil(min, step);
      const upper = floor(max, step);
      if (lower > upper)
        throw new Error("The bounds contain no award on this increment.");
      amount = highest(lower, lowest(upper, floor(amount + step / 2n, step)));
      updatedRule = { ...rule, min: multiplier(min), max: multiplier(max) };
      break;
    }
    case "Preferred": {
      const target = readUnits(input.amount, "Preference");
      updatedRule =
        input.preference === "ratio"
          ? { ...rule, ratio: multiplier(target) }
          : { ...rule, target: multiplier(target) };
      break;
    }
    case "Disabled":
      updatedRule = { ...rule, ...(previous ? { previous } : {}) };
      break;
  }
  if (input.policy !== "Disabled") requireMultiple(amount, step, "Award");
  const nextAward =
    input.policy === "Disabled"
      ? undefined
      : { ...cell, multiplier: multiplier(amount) };
  if (
    current.amount === nextAward?.multiplier &&
    JSON.stringify(current.rule) === JSON.stringify(updatedRule)
  )
    return draft;
  const awards = draft.awards.filter((award) => !sameCell(award, cell));
  if (nextAward) awards.push(nextAward);
  const paytable = decodePaytable(
    {
      ...settings,
      rules: [
        ...settings.rules.filter((item) => !sameCell(item, cell)),
        updatedRule,
      ],
    },
    { ...draft, awards },
  );
  return { ...draft, awards, paytable };
}

export function remapPayRules(
  settings: PaytableSettings,
  source: string,
  replacement: string,
  movedCounts: ReadonlySet<number>,
): PaytableSettings {
  return {
    ...settings,
    rules: settings.rules.flatMap((rule) => {
      if (rule.symbolId === source) {
        return movedCounts.has(rule.count)
          ? [{ ...rule, symbolId: replacement }]
          : [];
      }
      return rule.symbolId === replacement && movedCounts.has(rule.count)
        ? []
        : [rule];
    }),
  };
}

interface FitCell {
  readonly count: number;
  readonly current: bigint;
  readonly rule: PayRule | undefined;
  readonly step: bigint;
  readonly min: bigint;
  readonly max: bigint;
}

function fitCells(draft: LinesDraft, symbol: LinesSymbol) {
  const tier = tiers.indexOf(symbol.tier);
  const ranks = new Map(
    draft.symbols.map((item) => [item.id, tiers.indexOf(item.tier)]),
  );
  return draft.awards
    .filter(({ symbolId }) => symbolId === symbol.id)
    .map((award): FitCell => {
      const { rule, increment } = readPayCell(draft, award);
      const current = units(award.multiplier);
      const step = units(increment);
      let min = rule?.min ? units(rule.min) : step;
      let max = rule?.max ? units(rule.max) : maxUnits;
      if (rule?.policy === "Locked") min = max = current;
      for (const peer of draft.awards) {
        if (peer.symbolId === symbol.id || peer.count !== award.count) continue;
        const rank = ranks.get(peer.symbolId);
        const pay = units(peer.multiplier);
        if (rank === undefined) continue;
        if (rank < tier || pay === current) min = highest(min, pay);
        if (rank > tier || pay === current) max = lowest(max, pay);
      }
      return { count: award.count, current, rule, step, min, max };
    })
    .sort((left, right) => left.count - right.count);
}

interface FitGroup {
  readonly cells: FitCell[];
  step: bigint;
  min: bigint;
  max: bigint;
}

function groupTies(cells: readonly FitCell[]) {
  const groups: FitGroup[] = [];
  for (const cell of cells) {
    const last = groups.at(-1);
    if (last?.cells[0]?.current === cell.current) {
      last.cells.push(cell);
      last.step = commonIncrement(last.step, cell.step);
      last.min = highest(last.min, cell.min);
      last.max = lowest(last.max, cell.max);
    } else {
      groups.push({
        cells: [cell],
        step: cell.step,
        min: cell.min,
        max: cell.max,
      });
    }
  }
  return groups;
}

function suggestedAmount(
  cell: FitCell,
  cells: readonly FitCell[],
  previous: bigint | undefined,
  shape: Progression,
) {
  if (cell.rule?.target) return units(cell.rule.target);
  if (cell.rule?.ratio && previous !== undefined)
    return (
      (previous * units(cell.rule.ratio) + unitsPerWager / 2n) / unitsPerWager
    );

  const left = cells
    .filter((anchor) => anchor.count < cell.count && anchor.min === anchor.max)
    .at(-1);
  const right = cells.find(
    (anchor) => anchor.count > cell.count && anchor.min === anchor.max,
  );
  if (left && right) {
    const width = BigInt(right.count - left.count);
    const distance = BigInt(cell.count - left.count);
    const towardRight =
      shape === "Gentle"
        ? distance * (2n * width - distance)
        : shape === "Steep"
          ? distance * distance
          : distance * width;
    return left.min + ((right.min - left.min) * towardRight) / (width * width);
  }
  const ratio = shape === "Gentle" ? 2n : shape === "Standard" ? 3n : 5n;
  if (previous !== undefined) return previous * ratio;
  if (right) return right.min / ratio ** BigInt(right.count - cell.count);
  return cell.current;
}

export function proposePayRow(
  draft: LinesDraft,
  symbol: LinesSymbol,
  shape: Progression,
) {
  const cells = fitCells(draft, symbol);
  const groups = groupTies(cells);
  const values = new Map<number, string>();
  // Leave room for all later groups before choosing the nearest legal value.
  let upper = maxUnits;
  for (const group of [...groups].reverse()) {
    group.max = floor(lowest(upper, group.max), group.step);
    group.min = ceil(group.min, group.step);
    if (group.min > group.max)
      return {
        error: `${symbol.name} has no feasible progression. Check its locks, bounds, increments and tier order.`,
      };
    upper = group.max;
  }
  let previous: bigint | undefined;
  for (const group of groups) {
    const minimum = ceil(highest(group.min, previous ?? 0n), group.step);
    const total = group.cells.reduce(
      (sum, cell) => sum + suggestedAmount(cell, cells, previous, shape),
      0n,
    );
    const size = BigInt(group.cells.length);
    const nearest =
      ((total * 2n + size * group.step) / (2n * size * group.step)) *
      group.step;
    const fitted = highest(minimum, lowest(nearest, group.max));
    for (const cell of group.cells)
      if (fitted !== cell.current) values.set(cell.count, multiplier(fitted));
    previous = fitted;
  }
  return { values };
}

export function applyPayRow(
  draft: LinesDraft,
  symbolId: string,
  values: ReadonlyMap<number, string>,
): LinesDraft {
  if (values.size === 0) return draft;
  return {
    ...draft,
    awards: draft.awards.map((award) => {
      const proposed =
        award.symbolId === symbolId ? values.get(award.count) : undefined;
      return proposed === undefined
        ? award
        : { ...award, multiplier: proposed };
    }),
  };
}
