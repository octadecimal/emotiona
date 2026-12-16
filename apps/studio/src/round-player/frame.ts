import type { PlaybackEvent, PlaybackPayload, RoundPlayback } from "./source";

type Variant<Kind extends PlaybackPayload["kind"]> = Extract<
  PlaybackPayload,
  { kind: Kind }
>;
type Variables = Map<string, Variant<"variable-set">["value"]>;

export function projectFrame(playback: RoundPlayback, current: PlaybackEvent) {
  const round: Variables = new Map();
  const features: Variables[] = [];
  let spin: Variables = new Map();
  let grid: Variant<"grid-revealed"> | undefined;
  let reveal = -1;
  let wins: Variant<"wins-evaluated">["wins"] = [];

  for (const { sequence, payload } of playback.events) {
    if (sequence > current.sequence) break;
    switch (payload.kind) {
      case "grid-revealed":
        grid = payload;
        reveal = sequence;
        wins = [];
        break;
      case "wins-evaluated":
        wins = payload.wins;
        break;
      case "spin-started":
        spin = new Map();
        break;
      case "feature-entered":
        features.push(new Map());
        spin = new Map();
        break;
      case "feature-exited":
        features.pop();
        spin = new Map();
        break;
      case "variable-set": {
        const scopes = { round, feature: features.at(-1), spin };
        scopes[payload.scope]?.set(payload.id, payload.value);
        break;
      }
    }
  }

  const { payload } = current;
  const acceptedWins =
    payload.kind === "wins-evaluated"
      ? wins
      : payload.kind === "award-applied" && "lineId" in payload
        ? wins.filter((win) => win.lineId === payload.lineId)
        : [];
  const positions = new Set(
    acceptedWins.flatMap((win) =>
      win.positions.map(([reel, row]) => `${reel},${row}`),
    ),
  );
  return {
    grid,
    reveal,
    forced: playback.forced.has(reveal),
    positions,
    variables: { round, feature: features.at(-1), spin },
  };
}

export function formatAmount(amount: bigint) {
  const whole = amount / 1_000_000n;
  const fraction = (amount % 1_000_000n)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}×` : `${whole}×`;
}

export function eventTitle(payload: PlaybackPayload) {
  switch (payload.kind) {
    case "round-started":
      return "Round starts";
    case "spin-started":
      return "Spin starts";
    case "grid-revealed":
      return "Grid revealed";
    case "drawn":
      return `Draw · ${payload.id}`;
    case "variable-set":
      return `State change · ${payload.id}`;
    case "wins-evaluated":
      return payload.wins.length ? "Accepted wins" : "No accepted wins";
    case "award-applied":
      return `Award · ${"id" in payload ? payload.id : payload.lineId}`;
    case "feature-entered":
      return "Feature entered";
    case "feature-exited":
      return "Feature exited";
    case "round-completed":
      return "reason" in payload && payload.reason === "hard-cap"
        ? "Round complete · Hard cap"
        : "Round complete";
  }
}
