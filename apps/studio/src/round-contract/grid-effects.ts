import type { readSeededEvents } from "./seeded";
import { amount, array, ensure, index, object } from "./wire";

export const gridEffectsVersion = 7;
export const maxGridActions = 8;
export const maxGridRepeats = 8;
export const maxGridWeight = 10_000;
export const gridActions = [
  "mystery",
  "expand",
  "hold",
  "collect",
  "remove",
  "refill",
] as const;
const repeats = ["cascade", "respin"] as const;

function choice<const T extends readonly string[]>(
  input: unknown,
  options: T,
): T[number] {
  const match = options.find((option) => option === input);
  ensure(match, "Unknown grid effect.");
  return match;
}

function id(input: unknown) {
  ensure(
    typeof input === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(input),
    "Invalid grid effect ID.",
  );
  return input;
}

function position(column: unknown, row: unknown): [number, number] {
  const cell = [index(column), index(row)] as const;
  ensure(cell[0] < 5 && cell[1] < 3, "Invalid grid position.");
  return [...cell];
}

function selection(input: unknown) {
  ensure(
    typeof input === "object" && input !== null && "kind" in input,
    "Missing grid selection.",
  );
  const { kind } = input;
  switch (kind) {
    case "all":
    case "random":
      object(input, "kind");
      return { kind };
    case "symbol": {
      const wire = object(input, "kind id");
      return { kind, id: id(wire.id) };
    }
    case "position": {
      const wire = object(input, "kind column row");
      const [column, row] = position(wire.column, wire.row);
      return { kind, column, row };
    }
    default:
      throw new Error("Unknown grid selection.");
  }
}

function weighted<T extends string>(
  input: unknown,
  read: (value: unknown) => T,
  limit: number,
  compare: (left: T, right: T) => number,
): [T, number][] {
  ensure(
    Array.isArray(input) && input.length > 0 && input.length <= limit,
    "Invalid grid distribution size.",
  );
  const rows = array(input, (row): [T, number] => {
    ensure(
      Array.isArray(row) && row.length === 2,
      "Expected a grid choice and weight.",
    );
    const weight = index(row[1]);
    ensure(
      weight >= 1 && weight <= maxGridWeight,
      "Invalid grid choice weight.",
    );
    return [read(row[0]), weight];
  });
  rows.sort(([left], [right]) => compare(left, right));
  ensure(
    new Set(rows.map(([value]) => value)).size === rows.length,
    "Duplicate grid choice.",
  );
  const divisor = rows.reduce((a, [, weight]) => {
    let b = weight;
    while (b > 0) [a, b] = [b, a % b];
    return a;
  }, 0);
  return rows.map(([value, weight]) => [value, weight / divisor]);
}

function coinValue(input: unknown) {
  const value = amount(input);
  ensure(value >= 1n && value <= 1_000_000_000_000n, "Invalid coin value.");
  return value.toString();
}

function readAction(input: unknown) {
  ensure(
    typeof input === "object" && input !== null && "kind" in input,
    "Missing grid action.",
  );
  const kind = choice(input.kind, gridActions);
  const wire = object(
    input,
    kind === "collect" ? "id kind select values" : "id kind select",
  );
  const actionId = id(wire.id);
  const select = selection(wire.select);
  ensure(
    !["cascade", "respin", "forced-grid"].includes(actionId),
    "Reserved grid action ID.",
  );
  ensure(
    kind !== "refill" || select.kind !== "symbol",
    "Refill selects empty cells.",
  );
  return {
    id: actionId,
    kind,
    select,
    ...(kind === "collect" && {
      values: weighted(
        wire.values,
        coinValue,
        8,
        (left, right) => left.length - right.length || lexical(left, right),
      ),
    }),
  };
}

function lexical(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export type GridEffectAction = Readonly<ReturnType<typeof readAction>>;

export function readGridEffects(input: unknown) {
  const wire = object(input, "repeat limit refill actions");
  const repeat = choice(wire.repeat, repeats);
  const limit = index(wire.limit);
  ensure(limit >= 1 && limit <= maxGridRepeats, "Invalid grid repeat limit.");
  const refill = weighted(wire.refill, id, 128, lexical);
  ensure(
    Array.isArray(wire.actions) && wire.actions.length <= maxGridActions,
    "Too many grid actions.",
  );
  const actions = array(wire.actions, readAction);
  ensure(
    new Set(actions.map((action) => action.id)).size === actions.length,
    "Duplicate grid action ID.",
  );
  return { repeat, limit, refill, actions };
}

export type GridEffectsConfig = Readonly<ReturnType<typeof readGridEffects>>;

export function readGridTransformation(input: unknown) {
  const wire = object(
    input,
    "kind action operation before after positions held drawSequences collected",
  );
  const grid = (value: unknown) =>
    array(
      value,
      (column) => array(column, (cell) => (cell === null ? null : id(cell)), 3),
      5,
    );
  const cells = (value: unknown) => {
    ensure(
      Array.isArray(value) && value.length <= 15,
      "Too many grid positions.",
    );
    const positions = array(value, (cell) => {
      const [column, row] = array(cell, index, 2);
      return position(column, row);
    });
    ensure(
      new Set(positions.map(String)).size === positions.length,
      "Duplicate grid position.",
    );
    return positions;
  };
  ensure(
    Array.isArray(wire.drawSequences) && wire.drawSequences.length <= 16,
    "Too many grid draws.",
  );
  return {
    kind: "grid-transformed" as const,
    action: id(wire.action),
    operation: choice(wire.operation, [
      ...gridActions,
      ...repeats,
      "forced-grid",
    ] as const),
    before: grid(wire.before),
    after: grid(wire.after),
    positions: cells(wire.positions),
    held: cells(wire.held),
    drawSequences: array(wire.drawSequences, index),
    collected: amount(wire.collected),
  };
}

type Ledger = ReturnType<typeof readSeededEvents>;
type Payload = Ledger["events"][number]["payload"];
type Win = Extract<
  Payload,
  { kind: "win-rules-evaluated" }
>["candidates"][number];

export function verifyGridEffects(
  { events, completion }: Ledger,
  forced = false,
) {
  ensure(
    events[1]?.payload.kind === "spin-started",
    "Missing grid effects spin.",
  );
  const cellSource = events[17]?.payload.kind === "cells-revealed";
  const start = cellSource ? 17 : 7;
  const reveal = events[start]?.payload;
  ensure(
    reveal?.kind === "cells-revealed" || reveal?.kind === "grid-revealed",
    "Missing grid effects reveal.",
  );
  const initial = events.slice(2, start);
  ensure(
    initial.every(
      ({ payload }, index) =>
        payload.kind === "drawn" &&
        (reveal.kind === "cells-revealed"
          ? payload.id === `cell-${Math.floor(index / 3)}-${index % 3}` &&
            payload.bound <= 128 * 60 &&
            initial[0]?.payload.kind === "drawn" &&
            payload.bound === initial[0].payload.bound
          : payload.id === `reel-${index}` &&
            payload.value === reveal.stops[index] &&
            payload.bound <= 4096),
    ),
    "Invalid grid effects starting draw.",
  );
  let grid: (string | null)[][] = reveal.columns;
  let held: [number, number][] = [];
  let draws: number[] = [];
  let credits: Pick<Win, "id" | "amount">[] = [];
  let evaluated = false;
  let repeats = 0;
  for (const { payload, sequence } of events.slice(start + 1, -1)) {
    if (payload.kind === "award-applied") {
      const credit = credits.shift();
      ensure(
        credit?.id === payload.id && credit.amount === payload.requested,
        "Unexpected grid credit.",
      );
      continue;
    }
    ensure(credits.length === 0, "Missing grid credit.");
    if (payload.kind === "drawn") {
      ensure(
        payload.id.startsWith(`grid-${sequence}-`),
        "Invalid grid draw ID.",
      );
      draws.push(sequence);
      continue;
    }
    if (payload.kind === "grid-transformed") {
      ensure(
        String(draws) === String(payload.drawSequences),
        "Unmatched grid draw.",
      );
      ensure(
        JSON.stringify(grid) === JSON.stringify(payload.before),
        "Grid transformation starts from a different grid.",
      );
      ensure(
        held.every(
          ([column, row]) =>
            grid[column]?.[row] === payload.after[column]?.[row] &&
            payload.held.some(([c, r]) => c === column && r === row),
        ),
        "A held cell changed.",
      );
      ensure(
        payload.operation === "hold" || held.length === payload.held.length,
        "Unexpected sticky cell.",
      );
      const changed = grid.flatMap((column, reel) =>
        column.flatMap((cell, row) =>
          cell === payload.after[reel]?.[row] ? [] : [`${reel},${row}`],
        ),
      );
      ensure(
        changed.join(";") === payload.positions.map(String).join(";"),
        "Grid change positions disagree.",
      );
      if (payload.operation === "respin" || payload.operation === "cascade") {
        ensure(
          evaluated && ++repeats <= maxGridRepeats,
          "Unexpected grid repeat.",
        );
        evaluated = false;
      } else {
        ensure(!evaluated, "Grid action followed evaluation without a repeat.");
      }
      ensure(
        payload.operation !== "forced-grid" ||
          (forced && sequence === start + 1),
        "Forced grid found in a seeded round.",
      );
      ensure(
        payload.collected > 0n === (payload.operation === "collect"),
        "Invalid coin collection.",
      );
      if (payload.collected > 0n)
        credits.push({
          id: `grid-${sequence}.collection`,
          amount: payload.collected,
        });
      grid = payload.after;
      held = payload.held;
      draws = [];
      continue;
    }
    ensure(
      payload.kind === "win-rules-evaluated" &&
        !evaluated &&
        draws.length === 0,
      "Unexpected grid effects event.",
    );
    ensure(
      payload.candidates.every(
        (win, index) => win.id === `grid-${sequence}.win-${index}`,
      ),
      "Invalid grid win identity.",
    );
    credits = payload.candidates.filter(
      ({ disposition }) => disposition === "accepted",
    );
    evaluated = true;
  }
  ensure(
    draws.length === 0 &&
      (completion === "hard-cap" || (evaluated && credits.length === 0)),
    "Unfinished grid effects trace.",
  );
}
