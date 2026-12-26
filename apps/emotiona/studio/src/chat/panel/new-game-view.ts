// The words a new-game card shows, all from the draft Studio built. Nothing here
// needs an open game, so the card can be drawn without one.

import type { LinesDraft, LinesSymbol } from "../../model/lines-draft";
import { draftDimensions } from "../../model/lines-draft";
import { getVolatilityProfile } from "../../model/volatility-profiles";
import type { BuiltGame, NewGameReply } from "../new-game";
import type { GameDescription } from "../contract";
import { profileName, rtpTarget } from "./proposal-view";

export interface NewGameView {
  readonly grid: string;
  readonly symbols: readonly {
    readonly symbol: LinesSymbol;
    /** Starts Free Spins wherever it lands. */
    readonly scatter: boolean;
  }[];
  readonly freeSpins: string | null;
  readonly holdSpin: string | null;
  readonly targetRtp: string | null;
  readonly profile: string | null;
  /** What the person asked for that the game lacks. */
  readonly leftOut: string | null;
  readonly estimate: boolean;
  /** Each figure's name, the draft's value and the target's. */
  readonly rows: readonly (readonly [string, string, string])[];
  readonly disclosure: string | null;
  readonly warnings: readonly string[];
  /** Studio could not prove yet that the targets can be reached. */
  readonly unproven: boolean;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const share = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;

export const featureNames = ({ freeSpins, holdSpin }: LinesDraft) => [
  ...(freeSpins ? ["Free Spins"] : []),
  ...(holdSpin ? ["Hold & Spin"] : []),
];

export function readCreationTarget(value: unknown) {
  return typeof value === "string" && /^\d{1,5}(?:\.\d{1,6})?%$/u.test(value)
    ? value
    : undefined;
}

export function newGameFigures(
  natural: GameDescription["figures"],
  targets: GameDescription["targets"],
): NewGameView["rows"] {
  return natural && targets
    ? [
        ["Natural RTP", share(natural.rtp), targets.rtp],
        ["Hit rate", share(natural.hitRate), targets.hitRate],
        [
          "Volatility σ",
          `${natural.volatility.toFixed(2)}×`,
          profileName(targets.volatility),
        ],
      ]
    : [];
}

/** The reply's name, or one from what the game is. */
export function newGameName({ name, draft, figures }: BuiltGame) {
  if (name) return name;
  const profile = figures.targets?.volatility;
  const what = featureNames(draft).join(" and ") || "Lines";
  return profile
    ? `${getVolatilityProfile(profile).label}-volatility ${what}`
    : `New ${what}`;
}

/** What the game took from the proposal, for the note after a replacement. */
export function replacedLines(before: LinesDraft, after: LinesDraft) {
  const now = after.symbols.length;
  const was = before.symbols.length;
  const parts = ["Paytable", "reels", ...featureNames(after)];
  return [
    `${count(now, "symbol")}, ${now === was ? "as before" : `was ${was}`}`,
    `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)} from the proposal`,
  ];
}

/** What the model is told later of the game it described. */
export function newGameSummary(reply: NewGameReply) {
  const { symbols, features } = reply;
  const asked = {
    ...reply,
    kind: undefined,
    say: undefined,
    symbols:
      symbols.length > 0
        ? symbols.map(({ name, tier }) => `${name} (${tier})`).join(", ")
        : undefined,
    features: features.length > 0 ? features : undefined,
  };
  return JSON.stringify(asked, (_, value: unknown) => value ?? undefined);
}

export function describeNewGame(game: BuiltGame): NewGameView {
  const { draft, figures, figureNotes, leftOut, feasibility, warnings } = game;
  const { freeSpins, holdSpin } = draft;
  const { reels, rows } = draftDimensions(draft);
  const { natural, targets } = figures;
  const nameOf = (id: string) =>
    draft.symbols.find((symbol) => symbol.id === id)?.name ?? id;
  const profile = targets && profileName(targets.volatility);
  return {
    grid: `${reels} reels × ${rows} rows · ${count(draft.lines.length, "line")}`,
    symbols: draft.symbols.map((symbol) => ({
      symbol,
      scatter: symbol.id === freeSpins?.symbolId,
    })),
    freeSpins: freeSpins
      ? [
          `${freeSpins.entryThreshold} or more ${nameOf(freeSpins.symbolId)} scatters award ${count(freeSpins.initialSpins, "spin")}`,
          `retrigger on ${freeSpins.retriggerThreshold}`,
          ...(freeSpins.initialMultiplier > 1
            ? [`wins ×${freeSpins.initialMultiplier}`]
            : []),
        ].join(" · ")
      : null,
    holdSpin: holdSpin
      ? `${holdSpin.entryThreshold} or more ${nameOf(holdSpin.symbolId)} start ${count(holdSpin.initialSpins, "spin")}`
      : null,
    targetRtp: targets?.rtp ?? null,
    profile,
    leftOut: leftOut.length > 0 ? leftOut.join(", ") : null,
    estimate: natural?.estimate ?? false,
    rows: newGameFigures(natural, targets),
    disclosure:
      figureNotes.length > 0 && targets
        ? [
            ...figureNotes,
            `Create it for a playable draft now, then run Optimize until ${rtpTarget(targets.rtp)} to reach the exact RTP.`,
          ].join(" ")
        : null,
    warnings,
    unproven: (feasibility?.blockers.length ?? 0) > 0,
  };
}
