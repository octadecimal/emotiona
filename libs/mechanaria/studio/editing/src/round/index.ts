// A recorded round as steps. Step 0 is before the first event, and step n is after the
// first n events.
import type { Fields, Json } from "mechanaria-engine-core/contract";
import {
  answersTo,
  orchestrationsIn,
  type ResolvedGroup,
  type Written,
} from "mechanaria-engine-core/graph";
import { formatMoney } from "mechanaria-engine-core/money";
import { toMinorUnits } from "mechanaria-engine-core/wire";
import { z } from "zod";

/** What a round's session says about how money is written. */
interface MoneyWords {
  readonly currency: string;
  readonly language: string;
}

/**
 * The parts of a sample round that are read here. A kind of event that this code does not
 * know is shown by its own name.
 */
export interface PlayedRound {
  readonly session: MoneyWords;
  readonly answer: {
    readonly bet: string;
    readonly round: {
      readonly wager: string;
      readonly events: readonly PlayedEvent[];
    };
  };
}

export interface PlayedEvent {
  readonly modePath: readonly string[];
  readonly delta: string;
  readonly runningTotal: string;
  readonly payload: { readonly kind: string };
}

export interface Orchestrated {
  readonly at: string;
  readonly title: string;
  /** It has blocks. One without them answers the event with nothing. */
  readonly runs: boolean;
}

export interface RoundStep {
  readonly kind: string;
  /** In words, as in "wins evaluated". */
  readonly name: string;
  /** For a mark, as in "wins". */
  readonly short: string;
  readonly mode: string;
  /** What the event recorded. */
  readonly detail: string;
  /** The orchestrations that answer it. */
  readonly answers: readonly Orchestrated[];
  /** Those of an earlier event that claimed it. Then its own are not started. */
  readonly claimedBy: readonly Orchestrated[];
}

export interface RoundSteps {
  /** The event at `events[i]` is the last one shown at step `i + 1`. */
  readonly events: readonly RoundStep[];
  /** The steps the player can be at. A claim is passed in one go. */
  readonly stops: readonly number[];
  /** The events of one mode in a row, from `from` to `to`, both counted. */
  readonly bands: readonly {
    readonly mode: string;
    readonly from: number;
    readonly to: number;
  }[];
}

const words: Readonly<Record<string, readonly [name: string, short: string]>> =
  {
    "round-started": ["round started", "begin"],
    "spin-started": ["spin started", "spin"],
    drawn: ["stop drawn", "draw"],
    "grid-revealed": ["grid revealed", "grid"],
    "win-rules-evaluated": ["wins evaluated", "wins"],
    "award-applied": ["award applied", "award"],
    "round-completed": ["round completed", "end"],
  };

export function readRound(
  { session, answer }: PlayedRound,
  graph: ResolvedGroup,
): RoundSteps {
  const { bet, round } = answer;
  const money = (recorded: string) => {
    const minor = toMinorUnits(recorded, bet, round.wager);
    return minor === undefined ? "?" : formatMoney(minor, session);
  };
  const written = orchestrationsIn(graph);
  const owned = written.map(({ at, orchestration, group }) => ({
    name: at,
    orchestration,
    // Only the names and claims of the answers are asked for, never a call.
    scope: { targets: {}, orchestrations: group.group.orchestrations },
  }));
  const described = (at: string) => written.find((one) => one.at === at);

  const events = round.events;
  const answered: Orchestrated[][] = events.map(() => []);
  const claimed: Orchestrated[][] = events.map(() => []);
  const stops = [0];
  for (let at = 0; at < events.length;) {
    const [event, ...following] = events
      .slice(at)
      .map(({ payload }) => ({ payload: { kind: payload.kind } }));
    if (!event) break;
    const found = answersTo(event, following, owned);
    for (const { name, given } of found.phases.flat()) {
      const one = described(name);
      if (!one) continue;
      const orchestrated = toOrchestrated(one);
      answered[at]?.push(orchestrated);
      for (let next = 1; next <= (given.claimed?.length ?? 0); next += 1) {
        claimed[at + next]?.push(orchestrated);
      }
    }
    at += 1 + found.claimed;
    stops.push(at);
  }

  const steps = events.map((event, index): RoundStep => {
    const { kind } = event.payload;
    const [name, short] = words[kind] ?? [kind, kind];
    return {
      kind,
      name,
      short,
      mode: modeName(event.modePath),
      detail: detailOf(event, money),
      answers: answered[index] ?? [],
      claimedBy: claimed[index] ?? [],
    };
  });
  const bands: { mode: string; from: number; to: number }[] = [];
  steps.forEach(({ mode }, index) => {
    const last = bands.at(-1);
    if (last?.mode === mode) last.to = index;
    else bands.push({ mode, from: index, to: index });
  });
  return { events: steps, stops, bands };
}

function toOrchestrated({ at, orchestration }: Written): Orchestrated {
  return { at, title: orchestration.title, runs: "do" in orchestration };
}

function modeName(path: readonly string[]): string {
  const mode = path.at(-1) ?? "";
  if (mode === "base") return "Base game";
  const spaced = mode.replaceAll("-", " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const drawn = z.object({
  id: z.string(),
  value: z.number(),
  bound: z.number(),
});
const grid = z.object({ stops: z.array(z.number()) });
const wins = z.object({
  candidates: z.array(
    z.object({
      disposition: z.string(),
      lineId: z.string().optional(),
      symbolId: z.string(),
      amount: z.string(),
    }),
  ),
});
const award = z.object({ requested: z.string() });
const completed = z.object({ reason: z.string() });

function detailOf(
  { payload, delta, runningTotal }: PlayedEvent,
  money: (recorded: string) => string,
): string {
  switch (payload.kind) {
    case "round-started":
      return "The round begins. Nothing has been paid.";
    case "spin-started":
      return "The reels start to spin.";
    case "drawn": {
      const read = drawn.safeParse(payload);
      if (!read.success) break;
      const { id, value, bound } = read.data;
      return `${id} drew ${value} out of 0 to ${bound - 1}`;
    }
    case "grid-revealed": {
      const read = grid.safeParse(payload);
      if (!read.success) break;
      return `The reels stop at ${read.data.stops.join(", ")}`;
    }
    case "win-rules-evaluated": {
      const read = wins.safeParse(payload);
      if (!read.success) break;
      const paid = read.data.candidates.filter(
        ({ disposition }) => disposition === "accepted",
      );
      if (!paid.length) return "No wins";
      return paid
        .map(
          ({ symbolId, lineId, amount }) =>
            `${symbolId}${lineId ? ` on line ${lineId}` : ""} pays ${money(amount)}`,
        )
        .join(", ");
    }
    case "award-applied": {
      const read = award.safeParse(payload);
      if (!read.success) break;
      return `+${money(delta)}, ${money(runningTotal)} in this round`;
    }
    case "round-completed": {
      const read = completed.safeParse(payload);
      if (!read.success) break;
      const why =
        read.data.reason === "hard-cap" ? "The round hit its cap. " : "";
      return `${why}The round pays ${money(runningTotal)}`;
    }
  }
  const rest = Object.entries(payload).filter(([name]) => name !== "kind");
  return rest.length
    ? rest
        .map(([name, value]) => `${name} = ${JSON.stringify(value)}`)
        .join(", ")
    : "It recorded nothing else.";
}

/** One value of the game model, in words. Missing when the preview does not have it. */
export interface ModelValue {
  readonly name: string;
  readonly settled: string | undefined;
  readonly shown: string | undefined;
  /** Both are there, and the player has not seen the settled one yet. */
  readonly behind: boolean;
}

export function modelValues(
  values: Readonly<
    Record<string, { readonly settled: Json; readonly shown: Json }>
  >,
  fields: Fields,
  session: MoneyWords,
): ModelValue[] {
  return Object.entries(values).map(([name, { settled, shown }]) => {
    const isMoney = fields[`shown.${name}`]?.type === "money";
    const write = (value: Json | undefined) => {
      if (value === undefined || value === null) return undefined;
      if (isMoney && typeof value === "string") {
        return formatMoney(value, session) || undefined;
      }
      return typeof value === "string" ? value : JSON.stringify(value);
    };
    const written = { settled: write(settled), shown: write(shown) };
    return {
      name,
      ...written,
      behind:
        written.settled !== undefined &&
        written.shown !== undefined &&
        written.settled !== written.shown,
    };
  });
}

/** What a step shows, as in "Step 3 · Base game · wins evaluated". */
export function stepName(step: number, { events }: RoundSteps): string {
  const event = events[step - 1];
  return event
    ? `Step ${step} · ${event.mode} · ${event.name}`
    : `Step ${step}`;
}
