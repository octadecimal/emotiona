import {
  baseWager,
  type GridDimensions,
  type WagerMode,
} from "../round-contract/composed";
import { readLinesLedger } from "../round-contract/consumer";
import {
  readForcedFeatureTest,
  readSeededEvents,
  readSeededRound,
} from "../round-contract/seeded";
import type {
  ExpectedRoundExecution,
  ForcedFeatureKind,
} from "../round-contract/seeded";
import type { Layout } from "../round-contract/topology";
import { array, ensure, index, object } from "../round-contract/wire";

const sourceLabels = {
  natural: "Natural round",
  selected: "Selected round",
  weighted: "Weighted pool round",
  scenario: "Test scenario",
  automatic: "Automatic playback",
};

type RecordedSource = {
  readonly kind: Exclude<keyof typeof sourceLabels, "scenario">;
  readonly round: unknown;
  readonly layout?: Layout;
} & (
  | {
      readonly protocol: "seeded-v1";
      readonly expectedExecution?: ExpectedRoundExecution;
      readonly recordedAwards?: unknown;
    }
  | { readonly protocol: "lines-v1"; readonly recordedAwards?: never }
);

type ScenarioSource = {
  readonly kind: "scenario";
  // Scenarios use presentation events with independently marked forced reveals.
  readonly events: unknown;
  readonly forcedGridSequences: readonly number[];
  readonly layout?: Layout;
  readonly recordedAwards?: never;
};

export type RoundSource = RecordedSource | ScenarioSource;

type SeededEvent = ReturnType<typeof readSeededRound>["events"][number];
type RecordedAwards = Map<string, ReadonlySet<string>>;

type LinesEvent = ReturnType<typeof readLinesLedger>["events"][number];

export interface RoundPlayback {
  readonly kind: RoundSource["kind"];
  readonly label: string;
  readonly wager: bigint;
  readonly wagerMode?: WagerMode;
  readonly dimensions?: GridDimensions;
  readonly layout?: Layout;
  readonly events: readonly (SeededEvent | LinesEvent)[];
  readonly forced: ReadonlySet<number>;
  readonly awards: RecordedAwards;
  readonly maximumReturn: ReturnType<typeof readSeededRound>["maximumReturn"];
}

function readRecordedAwards(
  input: unknown,
  events: readonly SeededEvent[],
): RecordedAwards {
  ensure(
    typeof input === "object" && input !== null && !Array.isArray(input),
    "invalid recorded awards",
  );
  const entries = new Map<string, unknown>(Object.entries(input));
  const awards: RecordedAwards = new Map();
  let grid: { sequence: number; columns: (string | null)[][] } | undefined;
  for (const { sequence, payload } of events) {
    if (payload.kind === "grid-revealed" || payload.kind === "cells-revealed") {
      grid = { sequence, columns: payload.columns };
    } else if (payload.kind === "grid-transformed") {
      grid = { sequence, columns: payload.after };
    }
    if (payload.kind !== "award-applied" || !entries.has(payload.id)) continue;
    const { gridSequence, positions } = object(
      entries.get(payload.id),
      "gridSequence positions",
    );
    ensure(
      grid && grid.sequence === gridSequence,
      "invalid award grid reference",
    );
    const { columns } = grid;
    const maxPositions = columns.length * (columns[0]?.length ?? 0);
    ensure(
      Array.isArray(positions) &&
        positions.length > 0 &&
        positions.length <= maxPositions,
      "invalid award positions",
    );
    const cells = array(positions, (position) => {
      const [reel, row] = array(position, index, 2);
      ensure(
        reel !== undefined &&
          row !== undefined &&
          columns[reel]?.[row] !== undefined,
        "invalid award position",
      );
      return `${reel},${row}`;
    });
    const unique = new Set(cells);
    ensure(unique.size === cells.length, "invalid duplicate award position");
    awards.set(payload.id, unique);
  }
  ensure(awards.size === entries.size, "invalid award credit reference");
  return awards;
}

export function readPlayback(source: RoundSource): RoundPlayback {
  const label = sourceLabels[source.kind];
  let awards: RecordedAwards = new Map();
  if (source.kind === "scenario") {
    const { events } = readSeededEvents(source.events);
    const forced = new Set(source.forcedGridSequences);
    ensure(
      [...forced].every((sequence) => {
        const payload = events[sequence]?.payload;
        return (
          payload?.kind === "grid-revealed" ||
          (payload?.kind === "grid-transformed" &&
            payload.operation === "forced-grid")
        );
      }),
      "forced positions must reference grid reveal events",
    );
    const firstPayload = events[0]?.payload;
    const dimensions =
      firstPayload?.kind === "round-started"
        ? firstPayload.dimensions
        : undefined;
    const wagerMode =
      firstPayload?.kind === "round-started"
        ? firstPayload.wagerMode
        : undefined;
    const wager = wagerMode ? BigInt(wagerMode.cost) : baseWager;
    return {
      kind: source.kind,
      label,
      wager,
      ...(wagerMode !== undefined && { wagerMode }),
      ...(dimensions && { dimensions }),
      ...(source.layout !== undefined && { layout: source.layout }),
      events,
      forced,
      awards,
      maximumReturn: undefined,
    };
  }

  let events;
  let maximumReturn;
  let dimensions: GridDimensions | undefined;
  let wager: bigint = baseWager;
  let wagerMode: WagerMode | undefined;
  switch (source.protocol) {
    case "seeded-v1":
      ({ events, wager, wagerMode, maximumReturn, dimensions } =
        readSeededRound(source.round, source.expectedExecution));
      if (source.recordedAwards !== undefined) {
        awards = readRecordedAwards(source.recordedAwards, events);
      }
      break;
    case "lines-v1":
      events = readLinesLedger(source.round).events;
      break;
    default:
      throw new Error("unsupported playback protocol");
  }
  return {
    kind: source.kind,
    label,
    wager,
    ...(wagerMode !== undefined && { wagerMode }),
    ...(dimensions && { dimensions }),
    ...(source.layout !== undefined && { layout: source.layout }),
    events,
    forced: new Set<number>(),
    awards,
    maximumReturn,
  };
}

export function readFeatureTestPlayback(
  input: unknown,
  expected: ExpectedRoundExecution,
  kind: ForcedFeatureKind,
  layout?: Layout,
): RoundPlayback {
  const { events, maximumReturn, forced, dimensions } = readForcedFeatureTest(
    input,
    expected,
    kind,
  );
  const firstPayload = events[0]?.payload;
  const wagerMode =
    firstPayload?.kind === "round-started" ? firstPayload.wagerMode : undefined;
  const wager = wagerMode ? BigInt(wagerMode.cost) : baseWager;
  return {
    kind: "scenario",
    label: sourceLabels.scenario,
    wager,
    ...(wagerMode !== undefined && { wagerMode }),
    ...(dimensions && { dimensions }),
    ...(layout !== undefined && { layout }),
    events,
    maximumReturn,
    forced,
    awards: new Map(),
  };
}

export type PlaybackEvent = RoundPlayback["events"][number];
export type PlaybackPayload = PlaybackEvent["payload"];
