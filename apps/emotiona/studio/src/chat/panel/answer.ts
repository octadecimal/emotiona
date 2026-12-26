// An answer to a question, in the model's words with Studio's figures in their
// places, and where the game's wins come from. A sentence that names something
// Studio has no value for is left out whole, so no answer has a hole in it.

import { tiers } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { linesMode, resolveModeDraft } from "../../model/mode-overrides";
import { readPayCell } from "../../model/paytable-model";
import { evaluateWinsBySymbol } from "../../targets/game-synthesizer";
import { modeAwardName } from "../award-edit";
import type { FigureName, GameDescription, Reply, Segment } from "../contract";
import { describeGame } from "../describe-game";
import * as copy from "./copy";
import { listed, profileName } from "./proposal-view";

export interface WinSource {
  readonly name: string;
  readonly now: string;
  /** Null when there is no earlier game to compare with. */
  readonly before: string | null;
}

export interface WinTable {
  /** What the rows add up to: the hit rate, or the natural RTP. */
  readonly measure: "spins" | "rtp";
  readonly rows: readonly WinSource[];
  readonly compared: boolean;
}

export interface Answer {
  readonly title: string;
  /** The title for the compact bar. */
  readonly brief: string;
  /** Sentences, with every reference filled in. */
  readonly lines: readonly string[];
  readonly table: WinTable | null;
  /** The figures its title and its sentences show. */
  readonly figures: readonly FigureName[];
  /** It shows instant figures, and they leave the game's features out. */
  readonly estimate: boolean;
  /** What an instant figure leaves out, when the answer shows one. */
  readonly note: string | null;
  /** What the figures are not compared with, or are older than. */
  readonly comparison: string | null;
  /** The question needs a figure Studio can't work out at once. */
  readonly unmeasured: boolean;
}

/** What Studio knows about the game that was asked about. */
export interface Subject {
  readonly draft: LinesDraft;
  readonly symbolIds: ReadonlyMap<string, string>;
  /** The last applied proposal still in effect, and the game before it. */
  readonly earlier: {
    readonly title: string;
    readonly draft: LinesDraft;
  } | null;
}

type Instant = Extract<FigureName, "rtp" | "hit-rate" | "volatility">;

const isInstant = (name: FigureName): name is Instant =>
  name === "rtp" || name === "hit-rate" || name === "volatility";

const quoted = (title: string) => `“${title}”`;

/** A share as whole hundredths of a percent, which is what Studio shows. */
const hundredths = (share: number) => Math.round(share * 10_000);
const share = (value: number) => `${(value / 100).toFixed(2)}%`;
const points = (percent: string) =>
  Math.round(Number.parseFloat(percent) * 100);
const twoPlaces = (percent: string) => Number.parseFloat(percent).toFixed(2);

function figureText(game: GameDescription, name: FigureName): string | null {
  const { figures, targets } = game;
  switch (name) {
    case "rtp":
      return figures && share(hundredths(figures.rtp));
    case "hit-rate":
      return figures && share(hundredths(figures.hitRate));
    case "volatility":
      return figures && `${figures.volatility.toFixed(2)}×`;
    case "target-rtp":
      return targets && `${twoPlaces(targets.rtp)}%`;
    case "target-hit-rate":
      return targets && `${twoPlaces(targets.hitRate)}%`;
    case "target-volatility":
      return targets && profileName(targets.volatility);
    case "max-win":
      return targets && targets.maxWin;
    case "symbols":
      return String(game.symbols.filter(({ enabled }) => enabled).length);
    case "lines":
    case "reels":
    case "rows":
      return String(game[name]);
  }
}

const figureNames: Readonly<Record<FigureName, string>> = {
  rtp: "Natural RTP",
  "hit-rate": "Hit rate",
  volatility: "Volatility σ",
  "target-rtp": "Target RTP",
  "target-hit-rate": "Target hit rate",
  "target-volatility": "Target volatility",
  "max-win": "Largest win",
  lines: "Lines",
  symbols: "Symbols",
  reels: "Reels",
  rows: "Rows",
};

/** Splits what the model said where its own words end a sentence. */
function sentences(say: readonly Segment[]): Segment[][] {
  const found: Segment[][] = [[]];
  for (const segment of say) {
    if (segment.kind !== "words") {
      found.at(-1)?.push(segment);
      continue;
    }
    segment.words.split(/(?<=[.!?])\s+/u).forEach((words, index) => {
      if (index > 0) found.push([]);
      if (words.trim()) found.at(-1)?.push({ kind: "words", words });
    });
    if (/[.!?]\s*$/u.test(segment.words)) found.push([]);
  }
  return found.filter((sentence) => sentence.length > 0);
}

const joined = (parts: readonly string[]) =>
  parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+([.,;:!?)])/gu, "$1");

function reader({ draft, symbolIds, earlier }: Subject) {
  const { game } = describeGame(draft, null);
  const before = earlier && describeGame(earlier.draft, null).game;
  const symbol = (ref: string) =>
    draft.symbols.find(({ id }) => id === symbolIds.get(ref));

  function text(segment: Segment): string | null {
    switch (segment.kind) {
      case "words":
        return segment.words;
      case "figure": {
        const from = segment.when === "now" ? game : before;
        return from && figureText(from, segment.figure);
      }
      case "symbol":
        return symbol(segment.symbol)?.name ?? null;
      case "award": {
        const found = symbol(segment.symbol);
        if (!found || segment.count > game.reels) return null;
        const mode =
          segment.mode === "free-spins"
            ? draft.freeSpins
            : segment.mode === "hold-spin"
              ? draft.holdSpin
              : { modeId: linesMode.id };
        if (!mode) return null;
        const { amount } = readPayCell(
          resolveModeDraft(draft, mode.modeId).draft,
          { symbolId: found.id, count: segment.count },
        );
        const name = modeAwardName(
          draft,
          mode.modeId,
          segment.count,
          found.name,
        );
        return `${name} (${amount === undefined ? "off" : `${amount}×`})`;
      }
      case "reel":
        return segment.reel > game.reels ? null : `reel ${segment.reel}`;
      case "proposal":
        return earlier && quoted(earlier.title);
    }
  }
  return { game, before, text };
}

/** Every sentence Studio can fill in, and what those hold. */
function fill(say: readonly Segment[], text: (part: Segment) => string | null) {
  return sentences(say).flatMap((segments) => {
    const parts = segments.map(text);
    return parts.every((part) => part !== null)
      ? [{ segments, line: joined(parts) }]
      : [];
  });
}

/** What the model said about the game, as plain sentences. */
export const sayLines = (
  say: readonly Segment[],
  subject: Subject,
): readonly string[] => fill(say, reader(subject).text).map(({ line }) => line);

/**
 * Whole hundredths of a percent that add up to the total shown. Each part is
 * rounded down, and the largest remainders take what is left.
 */
function parts(shares: readonly number[], total: number): number[] {
  const exact = shares.map((value) => value * 10_000);
  const whole = exact.map(Math.floor);
  const left = total - whole.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest);
  for (const { index } of order.slice(0, Math.max(0, left)))
    whole[index] = (whole[index] ?? 0) + 1;
  return whole;
}

type Measure = WinTable["measure"];

/** Each tier's part of the hit rate or the RTP, and the symbols in it. */
function byTier(draft: LinesDraft, measure: Measure) {
  const { symbols, ...figures } = evaluateWinsBySymbol(draft);
  const part = measure === "rtp" ? "rtp" : "hitRate";
  const wins = new Map(symbols.map((entry) => [entry.symbolId, entry[part]]));
  const won = (id: string) => wins.get(id) ?? 0;
  const groups = tiers.map((tier) =>
    draft.symbols.filter(
      (symbol) =>
        symbol.tier === tier && (symbol.enabled || won(symbol.id) > 0),
    ),
  );
  const shares = parts(
    groups.map((group) => group.reduce((sum, { id }) => sum + won(id), 0)),
    hundredths(figures[part]),
  );
  return groups.map((group, index) => ({
    names: new Map(group.map(({ id, name }) => [id, name])),
    share: shares[index] ?? 0,
  }));
}

/** Which tier moved the figure most, in the direction it went. */
function cause(
  title: string,
  rows: readonly {
    readonly names: readonly string[];
    readonly now: number;
    readonly before: number;
  }[],
): string | null {
  const moves = rows.map(({ names, now, before }) => ({
    names,
    move: now - before,
  }));
  const total = moves.reduce((sum, { move }) => sum + move, 0);
  if (total === 0) return null;
  const along = moves
    .filter(({ move }) => move * total > 0)
    .sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
  const [most] = along;
  if (!most) return null;
  return `Since ${quoted(title)}, the ${total < 0 ? "drop" : "rise"} comes ${along.length > 1 ? "mostly " : ""}from ${listed(most.names)}.`;
}

function winTable(
  { draft, earlier }: Subject,
  measure: Measure,
  comparable: boolean,
) {
  const past = comparable ? earlier : null;
  const now = byTier(draft, measure);
  const before = past && byTier(past.draft, measure);
  const rows = now
    .map((tier, index) => {
      const was = before?.[index];
      return {
        // As the game names them now, with any symbol it has lost since.
        names: [...new Map([...(was?.names ?? []), ...tier.names]).values()],
        now: tier.share,
        before: was?.share ?? 0,
      };
    })
    .filter(({ names }) => names.length > 0);
  return {
    table: {
      measure,
      compared: past !== null,
      rows: rows.map((row) => ({
        name: row.names.join(", "),
        now: share(row.now),
        before: past && share(row.before),
      })),
    } satisfies WinTable,
    cause: past && cause(past.title, rows),
  };
}

function headline(game: GameDescription, lead: FigureName) {
  const value = figureText(game, lead);
  const name = figureNames[lead];
  if (value === null) return null;
  const brief = `${name} ${value}`;
  if (lead !== "hit-rate" || !game.targets) return { title: brief, brief };
  const target = twoPlaces(game.targets.hitRate);
  const gap = points(value) - points(target);
  return {
    title:
      gap === 0
        ? `${brief}, on target`
        : `${brief}, ${(Math.abs(gap) / 100).toFixed(2)} points ${gap < 0 ? "under" : "over"} the ${target}% target`,
    brief: `${brief} vs ${target}% target`,
  };
}

function instantNote(
  { targets }: GameDescription,
  shown: ReadonlySet<Instant>,
) {
  if (!targets || shown.size === 0) return null;
  if (shown.has("rtp"))
    return copy.naturalNote(
      figureNames.rtp,
      `${Number.parseFloat(targets.rtp)}%`,
    );
  if (shown.has("hit-rate"))
    return copy.naturalNote(
      figureNames["hit-rate"],
      `${twoPlaces(targets.hitRate)}%`,
    );
  return targets.volatility
    ? copy.naturalNote(
        "Volatility",
        `${profileName(targets.volatility)} volatility`,
      )
    : null;
}

export function answerQuestion(
  { say, table: wanted }: Extract<Reply, { readonly kind: "answer" }>,
  subject: Subject,
  changedSince: boolean,
  message = "",
): Answer {
  const { game, before, text } = reader(subject);
  const asked = say.flatMap((segment) =>
    segment.kind === "figure" ? [segment] : [],
  );
  const first = asked.find(({ when }) => when === "now")?.figure;
  const speaksOfRtp = /\b(?:rtp|payback|return to (?:the )?player)\b/iu;
  const implicitRtp =
    first === undefined &&
    (speaksOfRtp.test(message) ||
      say.some(
        (segment) =>
          segment.kind === "words" && speaksOfRtp.test(segment.words),
      ));
  const lead: FigureName | undefined = wanted
    ? first === "rtp" || implicitRtp
      ? "rtp"
      : "hit-rate"
    : first;
  const unmeasured =
    !game.figures &&
    (wanted !== null || asked.some(({ figure }) => isInstant(figure)));
  const filled = fill(say, text);
  const lines = filled.map(({ line }) => line);
  const missing = asked.some(({ when }) => when === "before") && !before;
  const wins =
    wanted && game.figures
      ? winTable(
          subject,
          lead === "rtp" ? "rtp" : "spins",
          Boolean(before?.figures),
        )
      : null;
  const head = lead && !unmeasured ? headline(game, lead) : null;
  const figures = new Set([
    ...(head && lead ? [lead] : []),
    ...filled.flatMap(({ segments }) =>
      segments.flatMap((part) => (part.kind === "figure" ? [part.figure] : [])),
    ),
  ]);
  const shown = new Set([...figures].filter(isInstant));
  const plain = unmeasured ? copy.noFigures : copy.aboutGame;
  return {
    title: head?.title ?? plain,
    brief: head?.brief ?? lines[0] ?? plain,
    lines: wins?.cause ? [wins.cause, ...lines] : lines,
    table: wins?.table ?? null,
    figures: [...figures],
    estimate:
      (wins !== null || shown.size > 0) && (game.figures?.estimate ?? false),
    note: instantNote(game, shown),
    comparison: changedSince
      ? copy.changedSince
      : missing
        ? copy.nothingToCompare
        : null,
    unmeasured,
  };
}
