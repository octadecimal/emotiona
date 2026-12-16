import { readLinesLedger } from "../round-contract/consumer";
import { readSeededEvents, readSeededLedger } from "../round-contract/seeded";
import { ensure } from "../round-contract/wire";

const sourceLabels = {
  natural: "Natural round",
  selected: "Selected round",
  weighted: "Weighted pool round",
  scenario: "Test scenario",
  automatic: "Automatic playback",
};

type RecordedSource = {
  readonly kind: Exclude<keyof typeof sourceLabels, "scenario">;
  readonly protocol: "seeded-v1" | "lines-v1";
  readonly round: unknown;
};

type ScenarioSource = {
  readonly kind: "scenario";
  // Scenarios use presentation events with independently marked forced reveals.
  readonly events: unknown;
  readonly forcedGridSequences: readonly number[];
};

export type RoundSource = RecordedSource | ScenarioSource;

export function readPlayback(source: RoundSource) {
  const label = sourceLabels[source.kind];
  if (source.kind === "scenario") {
    const { events } = readSeededEvents(source.events);
    const forced = new Set(source.forcedGridSequences);
    ensure(
      [...forced].every(
        (sequence) => events[sequence]?.payload.kind === "grid-revealed",
      ),
      "forced positions must reference grid reveal events",
    );
    return { label, events, forced };
  }

  let events;
  switch (source.protocol) {
    case "seeded-v1":
      events = readSeededLedger(source.round);
      break;
    case "lines-v1":
      events = readLinesLedger(source.round).events;
      break;
    default:
      throw new Error("unsupported playback protocol");
  }
  return { label, events, forced: new Set<number>() };
}

export type RoundPlayback = ReturnType<typeof readPlayback>;
export type PlaybackEvent = RoundPlayback["events"][number];
export type PlaybackPayload = PlaybackEvent["payload"];
