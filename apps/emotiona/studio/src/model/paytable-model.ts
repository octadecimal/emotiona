import { maxComposedAwards } from "../round-contract/composed";
import { awardUnits } from "../round-contract/resolution-exact";
import { draftDimensions } from "./grid-dimensions";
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
  readonly independent?: true;
}

export interface PaytableSettings {
  readonly increment: string;
  readonly rules: readonly PayRule[];
}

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
  const rule = draft.paytable?.rules.find((item) => sameCell(item, cell));
  const current = amount ?? rule?.previous;
  // Existing drafts can contain fine-grid awards before increments were authored.
  const inherited = inheritedIncrement(current, draft.paytable);
  return {
    amount,
    rule,
    policy: rule?.policy ?? (amount ? "Auto" : "Disabled"),
    increment: rule?.increment ?? inherited,
  } as const;
}

function inheritedIncrement(
  amount: string | undefined,
  settings: PaytableSettings | undefined,
) {
  if (settings) return settings.increment;
  return amount && units(amount) % units(defaultIncrement) !== 0n
    ? "0.000001"
    : defaultIncrement;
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
  reels = draftDimensions(draft).reels,
): PaytableSettings {
  const wire = object(input);
  const increment = multiplier(readUnits(wire.increment, "Default increment"));
  if (!Array.isArray(wire.rules) || wire.rules.length > maxComposedAwards)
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
        (symbol) =>
          symbol.id === symbolId && (symbol.enabled || policy === "Disabled"),
      ) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > reels ||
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
    if (cell.independent !== undefined && typeof cell.independent !== "boolean")
      throw new Error("Invalid award tie setting.");
    const rule: PayRule = {
      symbolId,
      count,
      policy,
      ...(cell.increment === undefined ? {} : { increment: multiplier(step) }),
      ...(cell.independent === true ? { independent: true } : {}),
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
  readonly independent?: boolean;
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
  const before =
    current.amount === undefined ? undefined : units(current.amount);
  const rule: PayRule = {
    ...cell,
    policy: input.policy,
    ...(override === undefined ? {} : { increment: multiplier(override) }),
    ...((input.independent ?? current.rule?.independent)
      ? { independent: true }
      : {}),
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
      if (before !== amount) {
        const table = fitAwards(draft);
        const symbol = table.symbols.get(cell.symbolId);
        if (!symbol) throw new Error("Select an enabled award.");
        requirePeerOrder(
          table,
          {
            ...cell,
            current: before,
            rule,
          },
          symbol,
          amount,
        );
      }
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
  const next = input.policy === "Disabled" ? undefined : amount;
  if (before === next) {
    if (JSON.stringify(current.rule) === JSON.stringify(updatedRule))
      return draft;
    if (
      !current.rule &&
      current.policy === input.policy &&
      !updatedRule.independent &&
      step === units(current.increment) &&
      (override === undefined || current.increment !== settings.increment)
    )
      return draft;
  }
  const awards =
    before === next
      ? draft.awards
      : [
          ...draft.awards.filter((award) => !sameCell(award, cell)),
          ...(next === undefined
            ? []
            : [{ ...cell, multiplier: multiplier(next) }]),
        ];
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
  action: "disable" | "delete",
): PaytableSettings {
  return {
    ...settings,
    rules: settings.rules.flatMap((rule) => {
      if (rule.symbolId === source) {
        if (action === "disable" && rule.policy === "Disabled") return [rule];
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

interface FitInput extends PayCell {
  readonly current: bigint | undefined;
  readonly rule: PayRule | undefined;
}

interface FitAward extends FitInput {
  readonly current: bigint;
  readonly step: bigint;
}

function fitAwards(draft: LinesDraft) {
  const rules = new Map(
    draft.paytable?.rules.map((rule) => [payKey(rule), rule]),
  );
  return {
    symbols: new Map(
      draft.symbols
        .filter(({ enabled }) => enabled)
        .map((symbol) => [symbol.id, symbol]),
    ),
    awards: draft.awards.map((award): FitAward => {
      const rule = rules.get(payKey(award));
      return {
        symbolId: award.symbolId,
        count: award.count,
        current: units(award.multiplier),
        rule,
        step: units(
          rule?.increment ??
            inheritedIncrement(award.multiplier, draft.paytable),
        ),
      };
    }),
  };
}

type FitTable = ReturnType<typeof fitAwards>;

function peerConstraint(
  cell: FitInput,
  symbol: LinesSymbol,
  peer: FitAward,
  peerSymbol: LinesSymbol,
) {
  if (sameCell(cell, peer)) return;
  const sameRow = cell.symbolId === peer.symbolId;
  if (!sameRow && cell.count !== peer.count) return;
  if (
    cell.current === peer.current &&
    !cell.rule?.independent &&
    !peer.rule?.independent
  )
    return "equal";
  const order = sameRow
    ? cell.count - peer.count
    : tiers.indexOf(symbol.tier) - tiers.indexOf(peerSymbol.tier);
  if (order > 0) return "at least";
  if (order < 0) return "at most";
}

function requirePeerOrder(
  table: FitTable,
  cell: FitInput,
  symbol: LinesSymbol,
  amount: bigint,
  row?: ReadonlyMap<number, bigint>,
) {
  for (const peer of table.awards) {
    const peerSymbol = table.symbols.get(peer.symbolId);
    if (!peerSymbol) continue;
    const constraint = peerConstraint(cell, symbol, peer, peerSymbol);
    const sameRow = cell.symbolId === peer.symbolId;
    const pay = (sameRow ? row?.get(peer.count) : undefined) ?? peer.current;
    const label = sameRow
      ? `${peer.count} matches`
      : `${peerSymbol.name} · ${peer.count} matches`;
    if (constraint === "equal" && amount !== pay)
      throw new Error(
        `Keep this award tied to ${label} or turn off Keep equal awards tied.`,
      );
    if (
      (constraint === "at least" && amount < pay) ||
      (constraint === "at most" && amount > pay)
    )
      throw new Error(
        `${sameRow ? "Match order" : "Tier order"} requires this award to be ${constraint} ${multiplier(pay)}× (${label}).`,
      );
  }
}

interface FitCell extends FitAward {
  readonly min: bigint;
  readonly max: bigint;
  readonly tiedToPeer: boolean;
  readonly lowerSource: string;
  readonly upperSource: string;
}

function fitCells(table: FitTable, symbol: LinesSymbol) {
  return table.awards
    .filter(({ symbolId }) => symbolId === symbol.id)
    .map((award): FitCell => {
      const { rule, current, step } = award;
      let min = rule?.min ? units(rule.min) : step;
      let max = rule?.max ? units(rule.max) : maxUnits;
      let tiedToPeer = false;
      let lowerSource = rule?.min ? "minimum bound" : "positive award step";
      let upperSource = rule?.max ? "maximum bound" : "maximum supported award";
      if (rule?.policy === "Locked") {
        min = max = current;
        lowerSource = upperSource = `${award.count}-match lock`;
      }
      for (const peer of table.awards) {
        if (peer.symbolId === symbol.id || peer.count !== award.count) continue;
        const peerSymbol = table.symbols.get(peer.symbolId);
        if (!peerSymbol) continue;
        const constraint = peerConstraint(award, symbol, peer, peerSymbol);
        if (!constraint) continue;
        if (constraint === "equal") tiedToPeer = true;
        const source =
          constraint === "equal"
            ? `tie with ${peerSymbol.name}`
            : `tier order with ${peerSymbol.name}`;
        if (
          (constraint === "at least" || constraint === "equal") &&
          peer.current > min
        ) {
          min = peer.current;
          lowerSource = source;
        }
        if (
          (constraint === "at most" || constraint === "equal") &&
          peer.current < max
        ) {
          max = peer.current;
          upperSource = source;
        }
      }
      return { ...award, min, max, tiedToPeer, lowerSource, upperSource };
    })
    .sort((left, right) => left.count - right.count);
}

interface FitGroup {
  readonly cells: FitCell[];
  step: bigint;
  min: bigint;
  max: bigint;
  lowerSource: string;
  upperSource: string;
}

function groupTies(cells: readonly FitCell[]) {
  const lastTiedIndex = new Map<bigint, number>();
  for (const [index, cell] of cells.entries())
    if (!cell.rule?.independent) lastTiedIndex.set(cell.current, index);
  const groups: FitGroup[] = [];
  let through = -1;
  for (const [index, cell] of cells.entries()) {
    const last = groups.at(-1);
    if (last && index <= through) {
      last.cells.push(cell);
      last.step = commonIncrement(last.step, cell.step);
      if (cell.min > last.min) {
        last.min = cell.min;
        last.lowerSource = cell.lowerSource;
      }
      if (cell.max < last.max) {
        last.max = cell.max;
        last.upperSource = cell.upperSource;
      }
    } else {
      groups.push({
        cells: [cell],
        step: cell.step,
        min: cell.min,
        max: cell.max,
        lowerSource: cell.lowerSource,
        upperSource: cell.upperSource,
      });
    }
    // Nondecreasing order forces the cells between tied awards to match as well.
    if (!cell.rule?.independent)
      through = Math.max(through, lastTiedIndex.get(cell.current) ?? index);
  }
  return groups;
}

function fitRow(table: FitTable, symbol: LinesSymbol) {
  const cells = fitCells(table, symbol);
  const groups = groupTies(cells);
  const tied =
    cells.some(({ tiedToPeer }) => tiedToPeer) ||
    groups.some((group) => group.cells.length > 1);
  // Leave room for all later groups before choosing the nearest legal value.
  let upper = maxUnits;
  let laterSource = "maximum supported award";
  for (const group of [...groups].reverse()) {
    const maximum = lowest(upper, group.max);
    const minimum = group.min;
    const upperSource =
      upper < group.max ? `match order and ${laterSource}` : group.upperSource;
    group.max = floor(maximum, group.step);
    group.min = ceil(minimum, group.step);
    const first = group.cells[0];
    if (group.min > group.max && first) {
      const matches = group.cells.map(({ count }) => count).join(", ");
      const tie = group.cells.length > 1 ? " for tied awards" : "";
      const message = `${symbol.name} has no feasible progression${tie} at ${matches} matches. A ${multiplier(group.step)}× step cannot satisfy the ${group.lowerSource} (${multiplier(minimum)}× minimum) and ${upperSource} (${multiplier(maximum)}× maximum).`;
      return { tied, issue: { count: first.count, message } };
    }
    upper = group.max;
    laterSource =
      group.max < maximum
        ? `${upperSource} rounded to a ${multiplier(group.step)}× step`
        : upperSource;
  }
  return { tied, cells, groups };
}

export function payRowIssues(draft: LinesDraft) {
  const table = fitAwards(draft);
  const issues = new Map<string, { count: number; message: string }>();
  for (const symbol of table.symbols.values()) {
    const { issue } = fitRow(table, symbol);
    if (issue) issues.set(symbol.id, issue);
  }
  return issues;
}

export function paysPerLine(draft: LinesDraft) {
  return draft.winRules?.rules.every(({ kind }) => kind === "line") ?? true;
}

export function paytableAttentionLabel(count: number) {
  return `${count} ${count === 1 ? "row needs" : "rows need"} attention`;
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
  const { cells, groups, tied, issue } = fitRow(fitAwards(draft), symbol);
  if (issue) return { tied, error: issue.message };
  const values = new Map<number, string>();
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
  return { values, tied };
}

export function applyPayRow(
  draft: LinesDraft,
  symbolId: string,
  values: ReadonlyMap<number, string>,
): LinesDraft {
  if (values.size === 0) return draft;
  const table = fitAwards(draft);
  const symbol = table.symbols.get(symbolId);
  if (!symbol) throw new Error("Select an enabled paytable row.");
  const cells = fitCells(table, symbol);
  const row = new Map(cells.map(({ count, current }) => [count, current]));
  for (const [count, input] of values) {
    if (!row.has(count)) throw new Error("The proposed award is disabled.");
    row.set(count, readUnits(input, "Award"));
  }
  if (cells.every((cell) => row.get(cell.count) === cell.current)) return draft;
  for (const cell of cells) {
    const amount = row.get(cell.count) ?? cell.current;
    requireMultiple(amount, cell.step, "Award");
    if (cell.rule?.policy === "Locked" && amount !== cell.current)
      throw new Error("The proposed award is locked.");
    if (
      (cell.rule?.min && amount < units(cell.rule.min)) ||
      (cell.rule?.max && amount > units(cell.rule.max))
    )
      throw new Error("The proposed award is outside its bounds.");
    requirePeerOrder(table, cell, symbol, amount, row);
  }
  return {
    ...draft,
    awards: draft.awards.map((award) => {
      const amount =
        award.symbolId === symbolId ? row.get(award.count) : undefined;
      return amount === undefined || amount === units(award.multiplier)
        ? award
        : { ...award, multiplier: multiplier(amount) };
    }),
  };
}
