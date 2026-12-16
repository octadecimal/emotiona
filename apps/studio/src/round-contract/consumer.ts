import { amount, array, ensure, id, index, object, version } from "./wire";

const TOTAL_WAGER = 1_000_000n;
const REELS = 5;
const ROWS = 3;

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

export function readDefinition(value: unknown, independent = false) {
  const wire = object(value, "version id modeId symbols strips lines awards");
  const definition = {
    version: version(wire.version),
    id: id(wire.id),
    modeId: id(wire.modeId),
    symbols: array(wire.symbols, id),
    strips: array(wire.strips, (strip) => array(strip, id), REELS),
    lines: array(wire.lines, (value) => {
      const line = object(value, "id rows");
      return { id: id(line.id), rows: array(line.rows, index, REELS) };
    }),
    awards: array(wire.awards, (value) => {
      const award = object(value, "symbolId count amount");
      return {
        symbolId: id(award.symbolId),
        count: index(award.count),
        amount: amount(award.amount),
      };
    }),
  };
  ensure(unique(definition.symbols), "invalid symbol IDs");
  ensure(
    definition.strips.every((strip) =>
      independent
        ? strip.length === 0
        : strip.length > 0 &&
          strip.every((symbol) => definition.symbols.includes(symbol)),
    ),
    "invalid strip",
  );
  ensure(
    unique(definition.lines.map((line) => line.id)) &&
      unique(definition.lines.map((line) => line.rows.join(","))) &&
      definition.lines.every((line) => line.rows.every((row) => row < ROWS)),
    "invalid lines",
  );
  ensure(
    unique(
      definition.awards.map(({ symbolId, count }) =>
        JSON.stringify([symbolId, count]),
      ),
    ) &&
      definition.awards.every(
        (award) =>
          definition.symbols.includes(award.symbolId) &&
          award.count >= 1 &&
          award.count <= REELS &&
          award.amount > 0n,
      ),
    "invalid awards",
  );
  return definition;
}

export function readSnapshot(value: unknown) {
  const wire = object(value, "version id evaluatorVersion definition");
  return {
    version: version(wire.version),
    id: id(wire.id),
    evaluatorVersion: version(wire.evaluatorVersion),
    definition: readDefinition(wire.definition),
  };
}

function readWin(value: unknown) {
  const wire = object(value, "lineId symbolId positions amount");
  return {
    lineId: id(wire.lineId),
    symbolId: id(wire.symbolId),
    positions: array(wire.positions, (position) => array(position, index, 2)),
    amount: amount(wire.amount),
  };
}

function readPayload(value: unknown) {
  ensure(
    typeof value === "object" && value !== null && "kind" in value,
    "missing event kind",
  );
  const { kind } = value;
  switch (kind) {
    case "round-started":
    case "round-completed":
      object(value, "kind");
      return { kind };
    case "grid-revealed": {
      const wire = object(value, "kind stops columns");
      return {
        kind,
        stops: array(wire.stops, index, REELS),
        columns: array(
          wire.columns,
          (column) => array(column, id, ROWS),
          REELS,
        ),
      };
    }
    case "wins-evaluated":
      return { kind, wins: array(object(value, "kind wins").wins, readWin) };
    case "award-applied":
      return { kind, lineId: id(object(value, "kind lineId").lineId) };
    default:
      throw new Error("unknown event kind");
  }
}

function readEvent(value: unknown) {
  const wire = object(value, "id sequence modePath delta runningTotal payload");
  return {
    id: id(wire.id),
    sequence: index(wire.sequence),
    modePath: array(wire.modePath, id, 1),
    delta: amount(wire.delta),
    runningTotal: amount(wire.runningTotal),
    payload: readPayload(wire.payload),
  };
}

type Snapshot = ReturnType<typeof readSnapshot>;
type Win = ReturnType<typeof readWin>;

function validateLine(
  definition: Snapshot["definition"],
  columns: string[][],
  line: Snapshot["definition"]["lines"][number],
  win: Win | undefined,
) {
  const symbol = columns[0]?.[line.rows[0] ?? -1];
  const mismatch = line.rows.findIndex(
    (row, reel) => columns[reel]?.[row] !== symbol,
  );
  const prefix = mismatch === -1 ? REELS : mismatch;
  const award = definition.awards
    .filter((award) => award.symbolId === symbol && award.count <= prefix)
    .reduce<(typeof definition.awards)[number] | undefined>(
      (best, candidate) => {
        if (
          !best ||
          candidate.amount > best.amount ||
          (candidate.amount === best.amount && candidate.count > best.count)
        ) {
          return candidate;
        }
        return best;
      },
      undefined,
    );
  if (!award || !win) {
    ensure(!award && !win, "missing or unexpected line win");
    return;
  }
  ensure(
    win.symbolId === symbol &&
      win.amount === award.amount &&
      win.positions.length === award.count &&
      win.positions.every(
        ([column, row], reel) => column === reel && row === line.rows[reel],
      ),
    "invalid winning positions or award",
  );
}

export function readLinesLedger(value: unknown) {
  const wire = object(value, "version id snapshotId wager events");
  const round = {
    version: version(wire.version),
    id: id(wire.id),
    snapshotId: id(wire.snapshotId),
    wager: amount(wire.wager),
    events: array(wire.events, readEvent),
  };
  ensure(round.wager === TOTAL_WAGER, "invalid total wager");

  const [start, reveal, evaluation] = round.events;
  const complete = round.events.at(-1);
  ensure(
    start?.payload.kind === "round-started" &&
      reveal?.payload.kind === "grid-revealed" &&
      evaluation?.payload.kind === "wins-evaluated" &&
      complete?.payload.kind === "round-completed",
    "invalid event order",
  );
  const credits = round.events.slice(3, -1);
  const { wins } = evaluation.payload;
  ensure(
    wins.length === credits.length &&
      unique(wins.map((win) => win.lineId)) &&
      wins.every(
        ({ positions }) =>
          positions.length > 0 &&
          positions.every(
            ([column, row]) =>
              column !== undefined &&
              column < REELS &&
              row !== undefined &&
              row < ROWS,
          ),
      ),
    "invalid win credits",
  );
  for (const [position, win] of wins.entries()) {
    const credit = credits[position];
    ensure(
      credit?.payload.kind === "award-applied" &&
        credit.payload.lineId === win.lineId &&
        credit.delta === win.amount,
      "invalid award credit",
    );
  }

  ensure(unique(round.events.map((event) => event.id)), "invalid event IDs");
  let total = 0n;
  for (const [sequence, event] of round.events.entries()) {
    total += event.delta;
    ensure(
      event.sequence === sequence &&
        event.modePath[0] === start.modePath[0] &&
        event.runningTotal === total &&
        (event.delta === 0n || event.payload.kind === "award-applied"),
      "invalid event ledger",
    );
  }
  return { ...round, reveal: reveal.payload, wins };
}

export function readRound(value: unknown, snapshot: Snapshot) {
  const { reveal, wins, ...round } = readLinesLedger(value);
  ensure(round.snapshotId === snapshot.id, "invalid snapshot reference");
  const { definition } = snapshot;
  ensure(
    round.events[0]?.modePath[0] === definition.modeId,
    "invalid mode path",
  );
  const { stops, columns } = reveal;
  ensure(
    definition.strips.every((strip, reel) => {
      const stop = stops[reel];
      return (
        stop !== undefined &&
        stop < strip.length &&
        columns[reel]?.every(
          (symbol, row) => symbol === strip[(stop + row) % strip.length],
        )
      );
    }),
    "grid disagrees with cyclic stops",
  );

  ensure(
    wins.every((win) =>
      definition.lines.some((line) => line.id === win.lineId),
    ),
    "invalid win credits",
  );
  for (const line of definition.lines) {
    validateLine(
      definition,
      columns,
      line,
      wins.find((win) => win.lineId === line.id),
    );
  }
  return round;
}
