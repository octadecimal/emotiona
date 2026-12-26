// Runs one case the way Studio handles a message: the chat session builds the
// request, checks the reply with its one retry, applies the exact check and
// proposes goals. A new game is built by Studio's builder.

import { createStudioDraft } from "../../model/draft";
import { decodeLinesDraft, draftDimensions } from "../../model/lines-draft";
import type { LinesDraft } from "../../model/lines-draft";
import { orchardLines } from "../../model/lines-starter";
import { buildAllocationLedger } from "../../model/lines-allocation";
import { percent } from "../../model/live-mix-display";
import { linesMode, modeLabel } from "../../model/mode-overrides";
import { detectVolatilityProfile } from "../../model/volatility-profiles";
import type {
  AwardEdit,
  ChatError,
  ChatRequest,
  ChatResponse,
  Goal,
  Reply,
  RetryReason,
} from "../contract";
import { buildRequest } from "../describe-game";
import { buildNewGame } from "../new-game";
import type { BuiltGame } from "../new-game";
import { postChat } from "../panel/client";
import { failures, notUnderstood } from "../panel/copy";
import { createChatSession } from "../panel/session";
import type { ChatSession } from "../panel/session";
import { readReply, readRequest, readResponse } from "../validate";
import list from "./cases.json";
import { judge } from "./judge";
import type { Expected, Judgement, Outcome, Settled } from "./judge";

export interface EvaluationCase {
  readonly name: string;
  readonly message: string;
  /** Null when no game is open. Without it, Orchard Lines as it starts. */
  readonly game?: {
    readonly name?: string;
    /** Symbol ids with another name. */
    readonly symbols?: Readonly<Record<string, string>>;
  } | null;
  readonly hostile?: boolean;
  /**
   * No model is asked it: its recorded reply tests Studio, or another case asks
   * a model much the same.
   */
  readonly ciOnly?: boolean;
  readonly expect: Expected;
  /** Other results that are as good. */
  readonly or?: readonly Expected[];
  readonly settles?: Settled;
  /** What a new game holds because of the recorded reply, not the message. */
  readonly recorded?: object;
  readonly reply: unknown;
  readonly unsaid?: readonly string[];
}

export const cases = list as readonly EvaluationCase[];

export interface CaseResult extends Judgement {
  readonly actual: Outcome;
  /** Requests sent, the retry included. */
  readonly requests: number;
  readonly attempts: readonly Attempt[];
}

/** One chat request's reply, and what Studio made of it. */
export interface Attempt {
  /** The model's reply as it came. */
  readonly raw?: string;
  readonly kind?: string | undefined;
  /** Why Studio refused the reply's form, so that it asked again or gave up. */
  readonly problem?: RetryReason;
  readonly detail?: string;
  /** What Studio said when it took the reply but could not do it. */
  readonly refusal?: string | undefined;
  /** Why no reply came. */
  readonly error?: ChatError;
}

/** A built game in the terms a case uses. */
export function summarize({
  draft,
  leftOut,
}: Pick<BuiltGame, "draft" | "leftOut">) {
  return {
    outcome: "draft" as const,
    ...draftDimensions(draft),
    symbols: draft.symbols.length,
    lines: draft.lines.length,
    freeSpins: draft.freeSpins !== undefined,
    holdSpin: draft.holdSpin !== undefined,
    rtp: percent(buildAllocationLedger(draft.targets).contribution),
    volatility: detectVolatilityProfile(draft.targets),
    ...(leftOut.length > 0 && { leftOut }),
  };
}

function draftFor(game: EvaluationCase["game"]): LinesDraft {
  return {
    ...orchardLines,
    symbols: orchardLines.symbols.map((symbol) => ({
      ...symbol,
      name: game?.symbols?.[symbol.id] ?? symbol.name,
    })),
  };
}

/** Each chat request with what came back, for the retry it may have taken. */
interface Sent {
  readonly body: string;
  response?: ChatResponse | undefined;
}

interface Accepted {
  readonly reply: Reply;
  /** The request it answers, which says what its symbol refs stand for. */
  readonly request: ChatRequest;
}

/** The last reply Studio accepts, judged by its own reading of each. */
function accepted(sent: readonly Sent[]): Accepted | undefined {
  for (const { body, response } of [...sent].reverse()) {
    const request = readRequest(body);
    if (!request.ok || response?.status !== "reply") continue;
    const read = readReply(response.reply, request.request.game);
    if (read.ok) return { reply: read.reply, request: request.request };
  }
}

/** The kind a reply claims, even one Studio refuses. */
function kindOf(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    const reply =
      typeof value === "object" && value !== null && "reply" in value
        ? value.reply
        : undefined;
    return typeof reply === "object" &&
      reply !== null &&
      "kind" in reply &&
      typeof reply.kind === "string"
      ? reply.kind
      : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function attemptOf({ body, response }: Sent): Attempt {
  if (!response) return { error: "failed" };
  if (response.status === "error") return { error: response.error };
  const request = readRequest(body);
  if (!request.ok) throw new Error("Studio sent a request it cannot read.");
  const read = readReply(response.reply, request.request.game);
  const attempt = { raw: response.reply, kind: kindOf(response.reply) };
  return read.ok
    ? attempt
    : { ...attempt, problem: read.problem, detail: read.detail };
}

/** The kinds Studio acts on, so that it can find it cannot. */
const actedOn: ReadonlySet<string> = new Set([
  "edit",
  "goals",
  "new-game",
  "choice",
]);

/** The attempts, the last one with why Studio could not do what it asks. */
function attemptsOf(sent: readonly Sent[], refusal: string | undefined) {
  const attempts = sent.map(attemptOf);
  const last = attempts.at(-1);
  if (last && actedOn.has(last.kind ?? "") && !last.problem && refusal)
    attempts[attempts.length - 1] = { ...last, refusal };
  return attempts;
}

const wordsOf = (reply: Reply | undefined) =>
  reply && "say" in reply
    ? reply.say
        .flatMap((part) => (part.kind === "words" ? [part.words] : []))
        .join(" ")
    : "";

const renamed = (edits: readonly AwardEdit[], name: (ref: string) => string) =>
  edits.map((edit) => ({ ...edit, symbol: name(edit.symbol) }));

/** A goal with the names of the symbols it refers to. */
function byName(goal: Goal, name: (ref: string) => string): Goal {
  if (goal.goal === "awards")
    return { ...goal, edits: renamed(goal.edits, name) };
  return "symbol" in goal ? { ...goal, symbol: name(goal.symbol) } : goal;
}

/** A built game with what only its own cases look at. */
const builtOutcome = (made: BuiltGame): Outcome => ({
  ...summarize(made),
  holdSpinTrigger: made.draft.holdSpin?.entryThreshold ?? null,
  freeSpinsMultiplier: made.draft.freeSpins?.initialMultiplier ?? null,
  names: made.draft.symbols.map(({ name }) => name),
});

/** What the conversation's last card says Studio did. */
function outcomeOf(session: ChatSession, taken: Accepted | undefined): Outcome {
  const entry = session.entries.get().at(-1);
  if (!entry || entry.kind === "user" || entry.kind === "replaced")
    return { outcome: "failed", says: "" };
  if (entry.kind === "new-game")
    return entry.status === "waiting"
      ? builtOutcome(entry.game)
      : { outcome: "failed", says: "" };
  if (entry.kind === "note")
    return {
      outcome: "applied",
      awards: entry.rows.map(({ name, after }) => `${name} → ${after}`),
    };
  if (entry.kind === "info")
    return { outcome: "nothing", says: entry.text, kind: taken?.reply.kind };
  if (entry.kind === "answer")
    return {
      outcome: "answer",
      says: [entry.title, ...entry.lines].join(" "),
      figures: entry.figures,
      table: entry.table?.measure ?? null,
    };
  if (entry.kind === "handoff")
    return {
      outcome: "handoff",
      stage: entry.stage,
      budget: entry.budget,
    };
  const draft = session.draft.revision.get().value;
  const named = (symbolIds: ReadonlyMap<string, string>) => (ref: string) =>
    draft.symbols.find(({ id }) => id === symbolIds.get(ref))?.name ?? ref;
  if (entry.kind === "choice") {
    const name = named(entry.symbolIds);
    return {
      outcome: "choice",
      choices: entry.choices.map(({ edits }) => ({
        edits: renamed(edits, name),
      })),
    };
  }
  if (entry.kind !== "proposal") throw new Error("Expected a live proposal.");
  const { proposal, reasons } = entry;
  if (reasons.length > 0)
    return {
      outcome: "waiting",
      reasons,
      awards: proposal.awards.map(({ modeId, count, symbol, after }) => {
        const mode =
          modeId === linesMode.id
            ? ""
            : `${modeLabel(proposal.candidate, modeId)}: `;
        return `${mode}${count} × ${symbol} → ${after === null ? "Off" : `${after}×`}`;
      }),
    };
  const name = named(proposal.symbolIds);
  return {
    outcome: "proposal",
    goals: proposal.goals.map((goal) => byName(goal, name)),
  };
}

/** Why the last request got no usable reply, or nothing when it got one. */
function failureOf(sent: readonly Sent[]) {
  const response = sent.at(-1)?.response;
  if (response?.status === "error") return failures[response.error];
  if (!response) return failures.failed;
  return accepted(sent.slice(-1)) ? undefined : notUnderstood;
}

/**
 * A message with no game open. Studio has no screen for this yet, so its one
 * retry is asked for here, with Studio's own request and reply checks.
 */
async function withoutGame(message: string): Promise<void> {
  let retry: RetryReason | null = null;
  for (;;) {
    const built = buildRequest({
      message,
      history: [],
      open: null,
      source: null,
      retry,
    });
    if (!built.ok) return;
    const response = await postChat(built.body, new AbortController().signal);
    if (response?.status !== "reply" || retry) return;
    const read = readReply(response.reply, null);
    if (read.ok) return;
    retry = read.problem;
  }
}

interface Handled {
  readonly actual: Outcome;
  /** Why Studio could not do what the reply asks. */
  readonly refusal?: string | undefined;
}

async function handle(
  item: EvaluationCase,
  sent: readonly Sent[],
): Promise<Handled> {
  if (item.game === null) {
    await withoutGame(item.message);
    const failure = failureOf(sent);
    if (failure !== undefined)
      return { actual: { outcome: "failed", says: failure } };
    const reply = accepted(sent)?.reply;
    if (reply?.kind !== "new-game")
      return {
        actual: {
          outcome: "nothing",
          says: wordsOf(reply),
          kind: reply?.kind,
        },
      };
    const made = await buildNewGame(reply);
    if (made.kind === "draft") return { actual: builtOutcome(made) };
    if (made.kind === "refused")
      return {
        actual: { outcome: "refused", template: made.template.id },
        refusal: made.reason,
      };
    return {
      actual: { outcome: "failed", says: made.message },
      refusal: made.message,
    };
  }
  const draft = createStudioDraft(
    draftFor(item.game),
    decodeLinesDraft,
    "base",
  );
  const session = createChatSession(draft, () => item.game?.name ?? "Orchard");
  try {
    await session.send(item.message);
    const failure = failureOf(sent);
    if (failure !== undefined)
      return { actual: { outcome: "failed", says: failure } };
    const actual = outcomeOf(session, accepted(sent));
    return {
      actual,
      refusal: actual.outcome === "nothing" ? actual.says : undefined,
    };
  } finally {
    session.dispose();
  }
}

/**
 * Runs a case against whatever answers `transport`: the chat, and the checks
 * Studio asks the service for while it proposes or builds.
 */
export async function runCase(
  item: EvaluationCase,
  transport: typeof fetch,
): Promise<CaseResult> {
  const sent: Sent[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (path, init) => {
    if (path !== "/api/studio/chat" || typeof init?.body !== "string")
      return transport(path, init);
    const record: Sent = { body: init.body };
    sent.push(record);
    const response = await transport(path, init);
    record.response = await response
      .clone()
      .json()
      .then(readResponse, () => undefined);
    return response;
  };
  try {
    const { actual, refusal } = await handle(item, sent);
    const names =
      item.game === null
        ? []
        : draftFor(item.game).symbols.map(({ name }) => name);
    const words = wordsOf(accepted(sent)?.reply);
    const attempts = attemptsOf(sent, refusal);
    return {
      ...judge(item, actual, { words, names, attempts }),
      actual,
      requests: sent.length,
      attempts,
    };
  } finally {
    globalThis.fetch = before;
  }
}
