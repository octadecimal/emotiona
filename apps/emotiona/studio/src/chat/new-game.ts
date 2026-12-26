// Builds a whole game from a new-game reply, with Studio's starters, builders
// and synthesizer. The model names what the game holds; every number is
// Studio's, and the same reply builds the same game.

import { applyPayoutWarnings } from "../fit/apply-payout-warnings";
import {
  autoSetting,
  clusteringRange,
  decodeLinesDraft,
  decodeSymbol,
  possibleLines,
  weightRange,
  tiers,
} from "../model/lines-draft";
import type { LinesDraft, LinesSymbol, ReelStop } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { generatePaths } from "../model/path-set";
import {
  defaultIncrement,
  multiplier,
  payRowIssues,
} from "../model/paytable-model";
import type { PaytableSettings } from "../model/paytable-model";
import {
  cascadeTemple,
  prismClusters,
  solarWays,
  vaultHoldSpin,
} from "../model/showcase-starters";
import { percent } from "../model/live-mix-display";
import {
  MAX_TARGET_RTP,
  MIN_TARGET_RTP,
  buildVolatilityMix,
  parseTargetRtpPercent,
} from "../model/volatility-profiles";
import {
  baseWager,
  defaultDimensions,
  maxComposedSteps,
} from "../round-contract/composed";
import type { FeasibilityReport } from "../runs/feasibility-client";
import { synthesizeMatchingGame } from "../targets/game-synthesizer";
import type { GameDescription, Reply } from "./contract";
import { describeGame } from "./describe-game";
import {
  Refused,
  applyChanges,
  checkName,
  newColor,
  newId,
} from "./goal-changes";
import type { ChangeGoal } from "./goal-changes";
import { feasibility } from "./proposal";
import type { Figures } from "./proposal";
import { tooLong } from "./round-budget";

export type NewGameReply = Extract<Reply, { kind: "new-game" }>;

/** The starter games a refusal points to, under the names New game shows. */
export const templates = {
  lines: { id: "orchard-lines", name: "Orchard Lines" },
  freeSpins: { id: "orchard-free-spins", name: "Orchard Free Spins" },
  holdSpin: { id: "vault-hold-spin", name: "Vault Hold & Spin" },
  ways: { id: "solar-ways", name: "Solar 243 Ways" },
  clusters: { id: "prism-clusters", name: "Prism Clusters" },
} as const;

export interface BuiltGame {
  readonly kind: "draft";
  /** A decoded draft, not yet opened or saved. */
  readonly draft: LinesDraft;
  readonly name: string | null;
  /** Features the reply asked for that the draft lacks. */
  readonly leftOut: readonly string[];
  readonly figures: Figures;
  /** What the instant figures leave out. Show them beside the figures. */
  readonly figureNotes: readonly string[];
  readonly feasibility: FeasibilityReport | null;
  readonly warnings: readonly string[];
}

export interface NotBuilt {
  readonly kind: "refused";
  /** Why, in words for the person. */
  readonly reason: string;
  /** The starter game to offer instead. */
  readonly template: (typeof templates)[keyof typeof templates];
}

export type NewGameOutcome =
  | BuiltGame
  | NotBuilt
  /** The caller's signal stopped it, which is no failure. */
  | { readonly kind: "cancelled"; readonly message: string };

const minSymbols = 2;
const maxSymbols = 12;
const { reels, rows } = defaultDimensions;
const cells = reels * rows;
/** A feature that starts less often than this is not one a person meets. */
const rarest = 1e-6;
/** A trigger symbol has one place in at least this many, on each reel. */
const triggerSpacing = 18;
/** How far the base game's return may miss its target, as a fraction. */
const closeEnough = 0.02;

/** The symbols of a game whose description names none. */
const unnamed: NewGameReply["symbols"] = orchardLines.symbols.map(
  ({ name, tier }) => ({ name, tier }),
);

/** How a symbol of each tier starts: its weight and stops on a reel. */
const tierStarts = {
  Low: { weight: 30, stops: 8 },
  Medium: { weight: 20, stops: 6 },
  High: { weight: 12, stops: 4 },
  Premium: { weight: 6, stops: 3 },
} as const;

const starterSymbols = [
  orchardLines,
  solarWays,
  cascadeTemple,
  prismClusters,
  vaultHoldSpin,
].flatMap(({ symbols }) => symbols);

/** The longest title the games service saves, in UTF-8 bytes. */
const titleBytes = 512;
/** The longest symbol name a game holds, in UTF-16 units. */
const symbolNameUnits = 48;

/** A name on one line, as the games service takes it. */
function oneLine(name: string) {
  return name.replace(/[\p{Cc}\s]+/gu, " ").trim();
}

/** The game's name, cut between characters to what can be saved. */
function title(written: string | null) {
  let kept = "";
  let size = 0;
  for (const character of oneLine(written ?? "")) {
    size += new TextEncoder().encode(character).length;
    if (size > titleBytes) break;
    kept += character;
  }
  return kept.trim() || null;
}

function symbolsFor(wanted: NewGameReply["symbols"]): LinesSymbol[] {
  if (wanted.length < minSymbols)
    throw new Refused(`A new game needs at least ${minSymbols} symbols.`);
  if (wanted.length > maxSymbols)
    throw new Refused(
      `A new game can start with at most ${maxSymbols} symbols.`,
    );
  const made: LinesSymbol[] = [];
  for (const { name: written, tier } of wanted) {
    const name = oneLine(written);
    if (!name) throw new Refused("Every symbol needs a name.");
    if (name.length > symbolNameUnits)
      throw new Refused(
        `The symbol name “${name}” is too long. Ask for a shorter one.`,
      );
    const sofar: LinesDraft = { ...orchardLines, symbols: made };
    checkName(sofar, name);
    const known = starterSymbols.find(
      (symbol) => symbol.name.toLowerCase() === name.toLowerCase(),
    );
    made.push(
      decodeSymbol({
        id: newId(sofar, name),
        name,
        icon: known?.icon ?? [...name][0]?.toUpperCase(),
        color: known?.color ?? newColor(sofar),
        tier,
        groups: [],
        enabled: true,
        weight: autoSetting(tierStarts[tier].weight, weightRange),
        clustering: autoSetting(20, clusteringRange),
      }),
    );
  }
  return made;
}

/**
 * The reply's symbols, with starter symbols added when its features would leave
 * fewer than two that only pay.
 */
function withFillers(reply: NewGameReply) {
  const wanted = (reply.symbols.length > 0 ? reply.symbols : unnamed).map(
    ({ name, tier }) => ({ name: oneLine(name), tier }),
  );
  const symbols = symbolsFor(wanted);
  const features = [reply.freeSpins, reply.holdSpin].filter(Boolean).length;
  const needed = features > 0 ? features + 2 : 0;
  const taken = new Set(wanted.map(({ name }) => name.toLowerCase()));
  const extra = unnamed
    .filter(({ name }) => !taken.has(name.toLowerCase()))
    .slice(0, Math.max(0, needed - wanted.length));
  return {
    // The added ones come first, so a feature starts on a symbol the reply named.
    symbols: extra.length > 0 ? symbolsFor([...extra, ...wanted]) : symbols,
    added: extra.map(({ name }) => name),
  };
}

/** The largest payout the targets ask for, in base wager units. */
function largestPayout({ ranges }: LinesDraft["targets"]) {
  return ranges
    .flatMap(({ exacts }) => exacts.map(({ payout }) => payout))
    .reduce((most, next) => (next > most ? next : most), 0n);
}

/** Whether all paylines paying the top award reach the largest target. */
function reaches({ awards, lines, targets }: LinesDraft) {
  const top = Math.max(...awards.map((award) => Number(award.multiplier)));
  return top * lines.length * Number(baseWager) >= largestPayout(targets);
}

/**
 * Starting awards, their step and the rules to keep while the synthesizer works.
 * The awards rise with the tier and the match count, with no two the same, so
 * the synthesizer keeps that order and ties nothing together. More paylines need
 * a finer step.
 *
 * The feasibility check refuses a target that no win can add up to:
 * - A target below the wager that is no multiple of a tenth needs an award that
 *   isn't one either. The smallest award is held at half a tenth for that.
 * - With `raised`, the top symbol's longest match pays enough for all paylines
 *   together to reach the largest target.
 */
function awardsFor(
  symbols: readonly LinesSymbol[],
  targets: LinesDraft["targets"],
  lines: number,
  raised: boolean,
) {
  const tenth = baseWager / 10n;
  const between = targets.ranges.some(({ exacts }) =>
    exacts.some(({ payout }) => payout < baseWager && payout % tenth !== 0n),
  );
  const step =
    lines > 25 ? "0.01" : lines > 5 || between ? "0.05" : defaultIncrement;
  const ranked = [...symbols].sort(
    (left, right) => tiers.indexOf(left.tier) - tiers.indexOf(right.tier),
  );
  const top = ranked.at(-1)?.id ?? "";
  // Rounded up to a whole wager, which every step divides.
  const all = BigInt(lines) * baseWager;
  const least = ((largestPayout(targets) + all - 1n) / all) * baseWager;
  const awards = symbols.flatMap(({ id }) => {
    const rank = ranked.findIndex((symbol) => symbol.id === id);
    const first = between && rank === 0 ? tenth / 2n : tenth * BigInt(rank + 1);
    return [1n, 4n, 16n].map((times, index) => {
      const amount = first * times;
      const short = raised && id === top && index === 2 && amount < least;
      return {
        symbolId: id,
        count: index + 3,
        multiplier: multiplier(short ? least : amount),
      };
    });
  });
  const rules: PaytableSettings["rules"] = [
    ...(between
      ? [{ symbolId: ranked[0]?.id ?? "", count: 3, policy: "Locked" as const }]
      : []),
    ...(raised
      ? [
          {
            symbolId: top,
            count: reels,
            policy: "Bounded" as const,
            min: multiplier(least),
            max: multiplier(targets.cap),
          },
        ]
      : []),
  ];
  return { awards, step, rules };
}

/**
 * A reel with each symbol's stops spread evenly round it. A trigger symbol has
 * only the stops its trigger needs, together, and the others fill the reel so
 * that features stay rare.
 */
function spread(
  symbols: readonly LinesSymbol[],
  triggers: ReadonlyMap<string, number>,
  reel: number,
): string[] {
  const ordinary = symbols.filter(({ id }) => !triggers.has(id));
  const held = [...triggers.values()].reduce((sum, size) => sum + size, 0);
  const filled = ordinary.reduce(
    (sum, { tier }) => sum + tierStarts[tier].stops,
    0,
  );
  const scale = Math.max(1, Math.ceil((held * (triggerSpacing - 1)) / filled));
  return symbols
    .flatMap(({ id, tier }, index) => {
      const size = triggers.get(id);
      const count = size ? 1 : tierStarts[tier].stops * scale;
      // Each reel turns the order, so the reels don't line up.
      const turn = ((index + reel * 2) % symbols.length) / symbols.length;
      return Array.from({ length: count }, (_, stop) => ({
        ids: Array<string>(size ?? 1).fill(id),
        at: (stop + turn) / count,
      }));
    })
    .sort((left, right) => left.at - right.at)
    .flatMap(({ ids }) => ids);
}

function targetsFor({ volatility, rtp }: NewGameReply) {
  try {
    return buildVolatilityMix(
      volatility ?? "medium",
      parseTargetRtpPercent(rtp ?? "96"),
    );
  } catch {
    throw new Refused(
      `Ask for a payback between ${percent(MIN_TARGET_RTP)} and ${percent(MAX_TARGET_RTP)}.`,
    );
  }
}

function paylines(count: number | null): LinesDraft["lines"] {
  if (count === null) return orchardLines.lines;
  if (count > possibleLines)
    throw new Refused(
      `A grid of five reels and three rows has at most ${possibleLines} paylines.`,
    );
  return generatePaths(count);
}

/** The features, with the editor's starting rules for what the reply omits. */
function withFeatures(draft: LinesDraft, reply: NewGameReply): LinesDraft {
  const goals: ChangeGoal[] = [];
  if (reply.freeSpins)
    goals.push({ goal: "free-spins", enabled: true, ...reply.freeSpins });
  if (reply.holdSpin)
    goals.push({ goal: "hold-spin", enabled: true, ...reply.holdSpin });
  if (goals.length === 0) return draft;
  // The builders start a feature on a star or a bell, else on the first symbol
  // they see, so they see the rarest tier first.
  const made = applyChanges(
    { ...draft, symbols: [...draft.symbols].reverse() },
    goals,
    new Map(),
  ).draft;
  return { ...made, symbols: draft.symbols };
}

/**
 * How many stops together each feature's symbol needs on a reel. A trigger
 * above the number of reels needs more than one in a reel's window.
 */
function triggerStacks({ freeSpins, holdSpin }: LinesDraft) {
  const size = (needs: number) => Math.min(rows, Math.ceil(needs / reels));
  return new Map([
    ...(freeSpins
      ? [[freeSpins.symbolId, size(freeSpins.entryThreshold)] as const]
      : []),
    ...(holdSpin
      ? [[holdSpin.symbolId, size(holdSpin.entryThreshold)] as const]
      : []),
  ]);
}

/**
 * The draft with its feature symbols held where they are and its award rules
 * set, for the synthesizer to work round. `release` takes them off again. With
 * `keepTriggerAwards`, the feature symbols' awards stay as they start.
 */
function hold(
  draft: LinesDraft,
  increment: string,
  rules: PaytableSettings["rules"],
  keepTriggerAwards: boolean,
) {
  const triggers = triggerStacks(draft);
  const strips = Array.from({ length: reels }, (_, reel) =>
    spread(draft.symbols, triggers, reel),
  );
  const lockedStops: ReelStop[] = strips.flatMap((strip, reel) =>
    strip.flatMap((id, stop) => (triggers.has(id) ? [{ reel, stop }] : [])),
  );
  const held: LinesDraft = {
    ...draft,
    paytable: {
      increment,
      rules: keepTriggerAwards
        ? [
            ...rules.filter(({ symbolId }) => !triggers.has(symbolId)),
            ...draft.awards
              .filter(({ symbolId }) => triggers.has(symbolId))
              .map(({ symbolId, count }) => ({
                symbolId,
                count,
                policy: "Locked" as const,
              })),
          ]
        : rules,
    },
    strips,
    ...(triggers.size > 0 && { lockedStops }),
    symbols: draft.symbols.map((symbol) =>
      triggers.has(symbol.id)
        ? { ...symbol, weight: { ...symbol.weight, policy: "Locked" } }
        : symbol,
    ),
  };
  const release = (candidate: LinesDraft): LinesDraft => {
    const made = { ...candidate, symbols: draft.symbols };
    delete made.lockedStops;
    delete made.paytable;
    return increment === defaultIncrement
      ? made
      : { ...made, paytable: { increment, rules: [] } };
  };
  return { held, release };
}

/** The chance that one spin of the base reels shows at least so many. */
function chance(draft: LinesDraft, symbolId: string, needed: number) {
  let total = [1];
  for (const strip of draft.strips) {
    const window = new Array<number>(rows + 1).fill(0);
    strip.forEach((_, stop) => {
      let shown = 0;
      for (let row = 0; row < rows; row++)
        if (strip[(stop + row) % strip.length] === symbolId) shown++;
      window[shown] = (window[shown] ?? 0) + 1 / strip.length;
    });
    const next = new Array<number>(total.length + rows).fill(0);
    total.forEach((left, have) =>
      window.forEach((right, shown) => {
        next[have + shown] = (next[have + shown] ?? 0) + left * right;
      }),
    );
    total = next;
  }
  return total.slice(needed).reduce((sum, value) => sum + value, 0);
}

/** The settings no game can have, refused before a form could word it. */
function checkFeatures({ freeSpins, holdSpin, lines }: NewGameReply) {
  const whole = (value: number | null, most: number, wrong: string) => {
    if (
      value !== null &&
      !(Number.isInteger(value) && value >= 1 && value <= most)
    )
      throw new Refused(wrong);
  };
  const spins = (what: string) => `Ask for 1 to ${maxComposedSteps} ${what}.`;
  whole(lines, Number.MAX_SAFE_INTEGER, "Ask for at least one payline.");
  whole(
    freeSpins?.trigger ?? null,
    Number.MAX_SAFE_INTEGER,
    "A Free Spins trigger needs at least 1 symbol.",
  );
  whole(
    freeSpins?.retrigger ?? null,
    Number.MAX_SAFE_INTEGER,
    "A Free Spins retrigger needs at least 1 symbol.",
  );
  whole(
    holdSpin?.trigger ?? null,
    Number.MAX_SAFE_INTEGER,
    "A Hold & Spin trigger needs at least 1 symbol.",
  );
  whole(freeSpins?.spins ?? null, maxComposedSteps, spins("free spins"));
  whole(
    freeSpins?.retriggerSpins ?? null,
    maxComposedSteps,
    spins("extra spins"),
  );
  whole(holdSpin?.spins ?? null, maxComposedSteps, spins("Hold & Spin spins"));
  whole(
    freeSpins?.multiplier ?? null,
    Number.MAX_SAFE_INTEGER,
    "A Free Spins multiplier starts at 1 or more.",
  );
  const asked = [
    freeSpins?.trigger,
    freeSpins?.retrigger,
    holdSpin?.trigger,
  ].find((value) => (value ?? 0) > cells);
  if (asked)
    throw new Refused(
      `A trigger of ${asked} symbols can't fit on a grid that shows ${cells}.`,
    );
}

function checkTriggers(draft: LinesDraft) {
  const { freeSpins, holdSpin } = draft;
  const features = [
    { name: "Free Spins", feature: freeSpins },
    { name: "Hold & Spin", feature: holdSpin },
  ];
  for (const { name, feature } of features)
    if (
      feature &&
      chance(draft, feature.symbolId, feature.entryThreshold) < rarest
    )
      throw new Refused(
        `${name} would almost never start, because the reels can hardly show ${feature.entryThreshold} of its symbol at once.`,
      );
  let retrigger = 0;
  if (freeSpins) {
    const { symbolId, retriggerThreshold, retriggerSpins } = freeSpins;
    retrigger = chance(draft, symbolId, retriggerThreshold);
    if (retrigger < rarest) {
      let most = retriggerThreshold - 1;
      while (most > 1 && chance(draft, symbolId, most) < rarest) most--;
      throw new Refused(
        `Free Spins would almost never retrigger on ${retriggerThreshold} symbols. Ask for a retrigger of ${most} or fewer.`,
      );
    }
    if (retriggerSpins * retrigger >= 1)
      throw new Refused(
        "These Free Spins would add spins faster than they use them, so they would never end. Ask for a higher retrigger or fewer extra spins.",
      );
  }
  const long = tooLong(draft, retrigger);
  if (long) throw new Refused(long);
}

/** The base game must pay back about what was asked for. */
function checkReturn({ figures, targets }: GameDescription) {
  const wanted = Number.parseFloat(targets?.rtp ?? "") / 100;
  if (!figures || !(Math.abs(figures.rtp - wanted) <= closeEnough))
    throw new Refused(
      `Studio couldn't bring the base game close to ${targets?.rtp} with these symbols and paylines. Try fewer paylines or more symbols.`,
    );
}

const leftOutNames = {
  cascades: "Cascades",
  "wager-modes": "Ante bets and bonus buys",
  other: "Another feature you described",
} as const;

function figureNotes(draft: LinesDraft) {
  const features = [
    ...(draft.freeSpins ? ["Free Spins"] : []),
    ...(draft.holdSpin ? ["Hold & Spin"] : []),
  ].join(" and ");
  return [
    "Natural RTP measures the base game only, with each stop equally likely. It is not the finished game's return.",
    ...(features
      ? [`It leaves out ${features}, so the finished game will return more.`]
      : []),
  ];
}

/** Why this version can't build the grid or the wins the reply names. */
function unsupported(reply: NewGameReply): NotBuilt | undefined {
  const { wins } = reply;
  if (wins !== null && wins !== "lines") {
    const template = wins === "ways" ? templates.ways : templates.clusters;
    return {
      kind: "refused",
      reason: `Studio can't build a game with ${wins} wins from a description yet, only line wins. Start from ${template.name}.`,
      template,
    };
  }
  if ((reply.reels ?? reels) !== reels || (reply.rows ?? rows) !== rows)
    return {
      kind: "refused",
      reason: `Studio can only build five reels of three rows from a description. Start from ${templates.lines.name} and change the grid there.`,
      template: templates.lines,
    };
}

async function build(
  reply: NewGameReply,
  signal: AbortSignal | undefined,
): Promise<BuiltGame> {
  checkFeatures(reply);
  const { symbols, added } = withFillers(reply);
  const targets = targetsFor(reply);
  const lines = paylines(reply.lines);
  const synthesize = (raised: boolean, keepTriggerAwards: boolean) => {
    const { awards, step, rules } = awardsFor(
      symbols,
      targets,
      lines.length,
      raised,
    );
    const plain: LinesDraft = {
      targets,
      symbols,
      strips: Array.from({ length: reels }, (_, reel) =>
        spread(symbols, new Map(), reel),
      ),
      lines,
      awards,
    };
    const { held, release } = hold(
      withFeatures(plain, reply),
      step,
      rules,
      keepTriggerAwards,
    );
    const { candidate, warnings } = synthesizeMatchingGame(held);
    return { draft: decodeLinesDraft(release(candidate)), warnings };
  };
  const ordered = ({ draft }: { draft: LinesDraft }) =>
    payRowIssues(draft).size === 0;
  // The top award is raised only for a game that could not reach its largest
  // target, because it leaves less of the return for every other award.
  let raised = false;
  let made = synthesize(raised, false);
  if (!reaches(made.draft)) {
    const next = synthesize(true, false);
    if (ordered(next)) [made, raised] = [next, true];
  }
  // A feature symbol seldom lands on a line, so the synthesizer can cut its
  // awards below a lesser tier's. Then they are held as they start.
  if (!ordered(made)) made = synthesize(raised, true);
  if (!ordered(made))
    throw new Refused(
      "Studio couldn't make a paytable that follows these symbols' tiers. Try fewer symbols or fewer paylines.",
    );
  const { draft, warnings } = made;
  checkTriggers(draft);
  const { game } = describeGame(draft, null);
  checkReturn(game);
  const report = await feasibility(draft, signal);
  return {
    kind: "draft",
    draft,
    name: title(reply.name),
    leftOut: [...new Set(reply.features)].map((item) => leftOutNames[item]),
    figures: { natural: game.figures, targets: game.targets },
    figureNotes: figureNotes(draft),
    feasibility: report,
    warnings: [
      ...(added.length > 0
        ? [
            `Added ${added.join(" and ")}, so each feature has a symbol of its own and two are left to pay.`,
          ]
        : []),
      // The figure notes say this in the chat's own words.
      ...warnings.filter((text) => !text.startsWith("Base-lines estimate")),
      ...(await applyPayoutWarnings(draft, signal)),
    ],
  };
}

/**
 * The game a new-game reply describes, or why Studio can't build it and which
 * starter to offer. It opens and saves nothing.
 */
export async function buildNewGame(
  reply: NewGameReply,
  { signal }: { readonly signal?: AbortSignal } = {},
): Promise<NewGameOutcome> {
  const cancelled = () => signal?.aborted === true;
  const stopped = { kind: "cancelled", message: "Cancelled." } as const;
  if (cancelled()) return stopped;
  const refusal = unsupported(reply);
  if (refusal) return refusal;
  try {
    const outcome = await build(reply, signal);
    return cancelled() ? stopped : outcome;
  } catch (error) {
    if (cancelled()) return stopped;
    if (!(error instanceof Error)) throw error;
    const template = reply.freeSpins
      ? templates.freeSpins
      : reply.holdSpin
        ? templates.holdSpin
        : templates.lines;
    // Only a Refused is worded for the chat. Any other message was written for
    // a form, or for no one.
    return {
      kind: "refused",
      reason:
        error instanceof Refused
          ? error.message
          : `Studio couldn't build a game from these settings. Ask for something simpler, or start from ${template.name}.`,
      template,
    };
  }
}
