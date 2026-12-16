const MAX_AMOUNT = 18_446_744_073_709_551_615n;
const TOTAL_WAGER = 1_000_000n;
const REELS = 5;
const ROWS = 3;

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function object(value: unknown, fields: string): Record<string, unknown> {
  ensure(
    typeof value === "object" && value !== null && !Array.isArray(value),
    "expected object",
  );
  const entries = Object.keys(value);
  const expected = fields.split(" ");
  ensure(
    entries.length === expected.length &&
      entries.every((key) => expected.includes(key)),
    "unexpected or missing field",
  );
  return value as Record<string, unknown>;
}

function array<T>(
  value: unknown,
  read: (item: unknown) => T,
  size?: number,
): T[] {
  ensure(
    Array.isArray(value) && (size === undefined || value.length === size),
    "invalid array",
  );
  return Array.from(value, read);
}

function version(value: unknown): 1 {
  ensure(value === 1, "unsupported version");
  return value;
}

function id(value: unknown): string {
  ensure(typeof value === "string" && value !== "", "invalid ID");
  return value;
}

function index(value: unknown): number {
  ensure(
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
    "invalid index",
  );
  return value;
}

function amount(value: unknown): bigint {
  ensure(
    typeof value === "string" &&
      value.length <= 20 &&
      /^(0|[1-9][0-9]*)$/.test(value),
    "invalid amount",
  );
  const parsed = BigInt(value);
  ensure(parsed <= MAX_AMOUNT, "invalid amount");
  return parsed;
}

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function readDefinition(value: unknown) {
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
    definition.strips.every(
      (strip) =>
        strip.length > 0 &&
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

export function readRound(value: unknown, snapshot: Snapshot) {
  const wire = object(value, "version id snapshotId wager events");
  const round = {
    version: version(wire.version),
    id: id(wire.id),
    snapshotId: id(wire.snapshotId),
    wager: amount(wire.wager),
    events: array(wire.events, readEvent),
  };
  ensure(round.snapshotId === snapshot.id, "invalid snapshot reference");
  ensure(round.wager === TOTAL_WAGER, "invalid total wager");

  const { definition } = snapshot;
  const [start, reveal, evaluation] = round.events;
  const complete = round.events.at(-1);
  ensure(
    start?.payload.kind === "round-started" &&
      reveal?.payload.kind === "grid-revealed" &&
      evaluation?.payload.kind === "wins-evaluated" &&
      complete?.payload.kind === "round-completed",
    "invalid event order",
  );
  const { stops, columns } = reveal.payload;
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

  const credits = round.events.slice(3, -1);
  const { wins } = evaluation.payload;
  ensure(
    wins.length === credits.length &&
      unique(wins.map((win) => win.lineId)) &&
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
        event.modePath[0] === definition.modeId &&
        event.runningTotal === total &&
        (event.delta === 0n || event.payload.kind === "award-applied"),
      "invalid event ledger",
    );
  }
  return round;
}
