import {
  limits,
  replySchema,
  requestSchema,
  responseSchema,
  stateSchema,
} from "./contract-files";
import type {
  AwardEdit,
  ChatRequest,
  ChatResponse,
  ChatState,
  GameDescription,
  FreeSpinsSettings,
  HoldSpinSettings,
  Reply,
  RetryReason,
  Segment,
} from "./contract";
import { mismatch } from "./schema";

export type ReadReply =
  | { readonly ok: true; readonly reply: Reply }
  | {
      readonly ok: false;
      readonly problem: RetryReason;
      readonly detail: string;
    };

export type ReadRequest =
  | { readonly ok: true; readonly request: ChatRequest }
  | {
      readonly ok: false;
      readonly problem: "invalid-request" | "message-too-long" | "too-large";
      readonly detail: string;
    };

/** Any number character of any script, superscripts and fractions included. */
const digit = /\p{N}/u;
const awardText = /^[0-9]{1,9}(\.[0-9]{1,6})?$/;
const percentText = /^[0-9]{1,3}(\.[0-9]{1,4})?$/;
/** A value of at most one, which is a percentage written as a fraction. */
const fractionText = /^(0?\.[0-9]{1,6}|1(\.0{1,6})?)$/;

/**
 * Whether a text says nothing. It counts what either `trim` here or in the
 * service removes, so both sides agree on an empty message.
 */
function blank(text: string) {
  return /^[\p{White_Space}\uFEFF]*$/u.test(text);
}

/** Characters as people count them here: Unicode code points. */
export function characters(text: string) {
  return [...text].length;
}

function parse(raw: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(raw) as unknown };
  } catch {
    return undefined;
  }
}

/**
 * A percentage in its plain form, from "94", "94%" or the fraction "0.94". A
 * text that is none of these stays as it is, to be refused.
 */
function plainPercent(text: string) {
  const unsigned = text.replace(/\s*%$/, "");
  if (unsigned !== text) return unsigned;
  return fractionText.test(text)
    ? String(Number((Number(text) * 100).toFixed(4)))
    : text;
}

/** The reply with every percentage in its plain form. */
function withPlainPercents(reply: Reply): Reply {
  if (reply.kind === "goals")
    return {
      ...reply,
      goals: reply.goals.map((goal) =>
        goal.goal === "rtp" ? { ...goal, rtp: plainPercent(goal.rtp) } : goal,
      ),
    };
  if (reply.kind === "new-game" && reply.rtp !== null)
    return { ...reply, rtp: plainPercent(reply.rtp) };
  return reply;
}

/** What a reply holds, gathered so each rule runs over all of it. */
interface Parts {
  /** Lists and texts that must not be empty. */
  readonly filled: (readonly unknown[] | string)[];
  readonly edits: (readonly AwardEdit[])[];
  readonly say: readonly Segment[];
  /** Words and names the model wrote, with their length limit. */
  readonly texts: [string, number][];
  /** Numbers and list sizes with their range. */
  readonly ranges: [number | null, number, number][];
  readonly percents: string[];
  readonly symbols: string[];
  readonly figures: boolean;
}

function gather(reply: Reply, stored: boolean): Parts {
  const say = "say" in reply ? reply.say : [];
  const parts: Parts = {
    filled: [],
    edits: [],
    say,
    texts: [],
    ranges: [[say.length, 0, limits.segments]],
    percents: [],
    symbols: [],
    figures: say.some(({ kind }) => kind !== "words" && kind !== "proposal"),
  };
  const { filled, edits, texts, ranges, percents, symbols } = parts;
  const freeSpins = (settings: FreeSpinsSettings) =>
    ranges.push(
      [settings.trigger, 1, 64],
      [settings.spins, 1, 1000],
      [settings.retrigger, 1, 64],
      [settings.retriggerSpins, 1, 1000],
      [settings.multiplier, 1, 1000],
    );
  const holdSpin = (settings: HoldSpinSettings) =>
    ranges.push([settings.trigger, 1, 64], [settings.spins, 1, 1000]);
  const name = (text: string) => texts.push([text, limits.nameCharacters]);
  const award = (list: readonly AwardEdit[]) => {
    edits.push(list);
    filled.push(list);
    ranges.push([list.length, 0, limits.edits]);
    for (const { symbol, count } of list) {
      symbols.push(symbol);
      ranges.push([count, 1, 8]);
    }
  };
  for (const segment of say) {
    if (segment.kind === "words")
      texts.push([segment.words, limits.wordsCharacters]);
    if (segment.kind === "symbol" || segment.kind === "award")
      symbols.push(segment.symbol);
    if (segment.kind === "award") ranges.push([segment.count, 1, 8]);
    if (segment.kind === "reel") ranges.push([segment.reel, 1, 8]);
  }
  switch (reply.kind) {
    case "edit":
      award(reply.edits);
      break;
    case "goals":
      filled.push(reply.goals);
      ranges.push([reply.goals.length, 0, limits.goals]);
      for (const goal of reply.goals) {
        if ("symbol" in goal) symbols.push(goal.symbol);
        switch (goal.goal) {
          case "awards":
            award(goal.edits);
            break;
          case "rtp":
            percents.push(goal.rtp);
            break;
          case "symbol-add":
          case "symbol-rename":
            name(goal.name);
            break;
          case "reel-length":
            ranges.push([goal.reel, 1, 8], [goal.length, 1, 4096]);
            break;
          case "reel-stops":
            ranges.push([goal.reel, 1, 8], [goal.stops, 0, 4096]);
            break;
          case "lines":
            ranges.push([goal.lines, 1, 1024]);
            break;
          case "grid":
            ranges.push([goal.reels, 1, 8], [goal.rows, 1, 8]);
            break;
          case "free-spins":
            freeSpins(goal);
            break;
          case "hold-spin":
            holdSpin(goal);
            break;
        }
      }
      break;
    case "new-game":
      if (reply.name !== null) name(reply.name);
      reply.symbols.forEach((symbol) => name(symbol.name));
      if (reply.rtp !== null) percents.push(reply.rtp);
      ranges.push(
        [reply.reels, 1, 8],
        [reply.rows, 1, 8],
        [reply.lines, 1, 1024],
        [reply.symbols.length, 0, limits.newSymbols],
        [reply.features.length, 0, 3],
      );
      if (reply.freeSpins) freeSpins(reply.freeSpins);
      if (reply.holdSpin) holdSpin(reply.holdSpin);
      break;
    case "answer":
      filled.push(reply.say);
      break;
    case "choice":
      ranges.push([
        reply.choices.length,
        stored ? 1 : limits.minChoices,
        limits.maxChoices,
      ]);
      reply.choices.forEach((choice) => award(choice.edits));
      break;
    case "handoff":
      ranges.push([reply.budget, 1, 1_000_000_000]);
      break;
  }
  return parts;
}

function brokenRule(reply: Reply, { filled, edits, texts }: Parts) {
  if (filled.some((item) => item.length === 0)) return "A list is empty.";
  if (texts.some(([text]) => blank(text))) return "A text is empty.";
  for (const list of edits) {
    const cells = list.map((edit) =>
      JSON.stringify([edit.symbol, edit.count, edit.mode]),
    );
    if (new Set(cells).size !== cells.length)
      return "One award is edited twice.";
  }
  if (reply.kind === "choice")
    for (const list of edits)
      if (new Set(list.map(({ symbol, mode }) => `${symbol} ${mode}`)).size > 1)
        return "A choice may change one symbol only.";
}

function outOfRange({ edits, texts, ranges, percents }: Parts) {
  if (
    ranges.some(
      ([value, min, max]) => value !== null && (value < min || value > max),
    )
  )
    return "A number or a list is outside its limits.";
  if (texts.some(([text, max]) => characters(text) > max))
    return "A text is too long.";
  const awards = edits.flat().map(({ award }) => award);
  if (awards.some((text) => !awardText.test(text) || !/[1-9]/.test(text)))
    return "An award must be a positive decimal.";
  if (percents.some((text) => !percentText.test(text)))
    return "A percentage must be a decimal.";
}

function unknownReference(
  reply: Reply,
  { symbols, figures, edits, say }: Parts,
  game: GameDescription | null,
) {
  if (!game) {
    const needsGame =
      !["new-game", "answer", "cant"].includes(reply.kind) ||
      (reply.kind === "answer" && reply.table !== null);
    if (needsGame || figures) return "No game is open.";
    return;
  }
  const refs = new Set(game.symbols.map(({ ref }) => ref));
  if (symbols.some((symbol) => !refs.has(symbol)))
    return "A symbol reference is not in the game.";
  const { freeSpins, holdSpin } = game.features;
  // An edit may also pay in a feature the same reply turns on. A choice's edits
  // and every segment speak of the game as it is.
  const added = new Set<string>(
    reply.kind === "goals"
      ? reply.goals.flatMap((goal) =>
          "enabled" in goal && goal.goal !== "symbol-enabled" && goal.enabled
            ? [goal.goal]
            : [],
        )
      : [],
  );
  const edited = edits
    .flat()
    .map(({ mode }) => mode)
    .filter((mode) => mode === null || !added.has(mode));
  const said = say.map((segment) =>
    segment.kind === "award" ? segment.mode : null,
  );
  const named = [...edited, ...said];
  if (
    (!freeSpins && named.includes("free-spins")) ||
    (!holdSpin && named.includes("hold-spin"))
  )
    return "A mode reference is not in the game.";
}

/**
 * Checks one model reply against the game its request described. Studio alone
 * judges a reply: the service and the worker pass the model's text on.
 */
export function readReply(
  raw: string,
  game: GameDescription | null,
): ReadReply {
  return readReplyValue(parse(raw), game);
}

/** Checks the stored recipe itself. References are resolved by Studio when rebuilt. */
export function readRecipe(value: unknown): ReadReply {
  return readReplyValue({ value }, undefined);
}

function readReplyValue(
  parsed: { value: unknown } | undefined,
  game: GameDescription | null | undefined,
): ReadReply {
  const fail = (problem: RetryReason, detail: string): ReadReply => ({
    ok: false,
    problem,
    detail,
  });
  if (!parsed) return fail("not-json", "The reply is not JSON.");
  const shape = mismatch(replySchema, parsed.value);
  if (shape) return fail("wrong-shape", shape);
  const reply = withPlainPercents((parsed.value as { reply: Reply }).reply);
  const parts = gather(reply, game === undefined);
  const rule = brokenRule(reply, parts);
  if (rule) return fail("wrong-shape", rule);
  if (parts.texts.some(([text]) => digit.test(text)))
    return fail("digits", "A text or a name holds a number character.");
  const range = outOfRange(parts);
  if (range) return fail("out-of-range", range);
  const reference =
    game === undefined ? undefined : unknownReference(reply, parts, game);
  if (reference) return fail("unknown-reference", reference);
  return { ok: true, reply };
}

/** Checks a request's size, shape and limits, as the server also does. */
export function readRequest(raw: string): ReadRequest {
  const fail = (
    problem: "invalid-request" | "message-too-long" | "too-large",
    detail: string,
  ): ReadRequest => ({ ok: false, problem, detail });
  if (new TextEncoder().encode(raw).length > limits.requestBytes)
    return fail("too-large", "The request is over the size limit.");
  const parsed = parse(raw);
  if (!parsed) return fail("invalid-request", "The request is not JSON.");
  const shape = mismatch(requestSchema, parsed.value);
  if (shape) return fail("invalid-request", shape);
  const request = parsed.value as ChatRequest;
  if (blank(request.message))
    return fail("invalid-request", "The message is empty.");
  if (characters(request.message) > limits.messageCharacters)
    return fail("message-too-long", "The message is over the limit.");
  if (
    request.history.length > limits.exchanges ||
    request.history.some(
      ({ message, reply }) =>
        characters(message) > limits.messageCharacters ||
        characters(reply) > limits.replySummaryCharacters,
    )
  )
    return fail("invalid-request", "The history is over its limits.");
  return { ok: true, request };
}

export function readResponse(input: unknown): ChatResponse | undefined {
  return mismatch(responseSchema, input) === null
    ? (input as ChatResponse)
    : undefined;
}

export function readState(input: unknown): ChatState | undefined {
  return mismatch(stateSchema, input) === null
    ? (input as ChatState)
    : undefined;
}
