// A run by hand against a real source: the cases one by one, no faster than six
// requests a minute, and a report. It stops before it would pass fifty requests
// or the price limit, and at once when the account can't go on. Started by
// scripts/chat/evaluate.ts.

import { chatVersion } from "../contract";
import type { ChatError, ChatResponse } from "../contract";
import { readResponse, readState } from "../validate";
import { passRule } from "./judge";
import { cases as everyCase, runCase } from "./run";
import type { Attempt, CaseResult, EvaluationCase } from "./run";

export interface LiveOptions {
  /** Reaches a local service, signed in. */
  readonly transport: typeof fetch;
  readonly source: "subscription" | "openrouter";
  /** US dollars. A paid model is asked only within it. */
  readonly maxCost?: number;
  /** What tells one set of instructions from another. */
  readonly instructions: string;
  readonly cases?: readonly EvaluationCase[];
  readonly now?: () => number;
  readonly wait?: (milliseconds: number) => Promise<void>;
  readonly progress?: (line: string) => void;
}

/** Why a run can't start, in words for the person. */
export class LiveError extends Error {}

const chatPath = "/api/studio/chat";
/** Six a minute. */
const spacing = 10_000;
const most = 50;
/** The most the service lets a model write for one reply. */
const replyTokens = 16_384;
const stopping: ReadonlySet<ChatError> = new Set([
  "daily-limit",
  "no-credit",
  "key-rejected",
  "not-connected",
  "not-offered",
  "out-of-quota",
  "off",
  "too-old",
  "untested-version",
  "no-private-provider",
  "format-unsupported",
  "model-gone",
  "no-free-model",
]);
/** A source in one of these states would answer no request. */
const unusable: ReadonlySet<string> = new Set([
  "off",
  "out-of-quota",
  "too-old",
  "untested-version",
  "not-connected",
]);

interface Price {
  readonly prompt: number;
  readonly completion: number;
  readonly request: number;
  /** How much the service adds to each message. */
  readonly added: number;
}

const fields = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? { ...value } : {};

async function read(transport: typeof fetch, path: string) {
  const response = await transport(path);
  if (!response.ok)
    throw new LiveError(`The service refused ${path}: ${response.status}.`);
  return (await response.json()) as unknown;
}

/** What the model the account uses can cost, or nothing when it is free. */
async function paidPrice(transport: typeof fetch): Promise<Price | undefined> {
  const openrouter = `${chatPath}/openrouter`;
  const settings = fields(await read(transport, `${openrouter}/settings`));
  const offer = fields(await read(transport, `${openrouter}/models`));
  const chosen = settings.model ?? offer.defaultModel;
  const model = (Array.isArray(offer.models) ? offer.models : [])
    .map(fields)
    .find(({ id }) => id === chosen);
  if (!model) throw new LiveError("The account's model is not on offer now.");
  if (model.free === true) return undefined;
  const price = {
    prompt: Number(model.promptPrice),
    completion: Number(model.completionPrice),
    request: Number(model.requestPrice),
    added: Number(offer.addedCharacters),
  };
  if (!Object.values(price).every((value) => value >= 0))
    throw new LiveError("The account's model has no readable price.");
  return price;
}

/** A token is at least one byte, and a character at most four. */
const worstCost = (price: Price, body: string) =>
  (new TextEncoder().encode(body).length + 4 * price.added) * price.prompt +
  replyTokens * price.completion +
  price.request;

/** A table cell that can hold no link, markup or second column. */
const code = (text: string) =>
  `\`${text.replace(/`/gu, "'").replace(/\|/gu, "/").replace(/\s+/gu, " ")}\``;

/** Studio's own words as they are, unless they could make a link or markup. */
const prose = (text: string) => (/[[\]<`*]/u.test(text) ? code(text) : text);

/** A reply in a block it cannot close, laid out when it is JSON. */
function block(raw: string) {
  let text = raw;
  try {
    text = JSON.stringify(JSON.parse(raw), null, 2);
  } catch (error) {
    // What is not JSON is shown as it came.
    if (!(error instanceof SyntaxError)) throw error;
  }
  const longest = Math.max(
    2,
    ...(text.match(/`+/gu) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  return [fence, text, fence];
}

function attemptLines(attempt: Attempt, index: number) {
  const label = `Attempt ${index + 1}:`;
  if (attempt.raw === undefined)
    return [`${label} no reply, ${attempt.error ?? "failed"}.`, ""];
  const { problem, detail = "", refusal } = attempt;
  const verdict = problem
    ? `refused, ${problem}: ${prose(detail)}`
    : `accepted.${refusal ? ` Studio: ${prose(refusal)}` : ""}`;
  return [`${label} ${verdict}`, "", ...block(attempt.raw), ""];
}

interface Entry {
  readonly item: EvaluationCase;
  readonly result: CaseResult;
  readonly cost: number | undefined;
}

/** The last request got no reply, so there is nothing to call wrong. */
const unanswered = ({ result }: Entry) =>
  result.attempts.at(-1)?.error !== undefined;

/** A case asked twice: the later answer, with all that was tried. */
const asked = (first: Entry, again: Entry): Entry => ({
  item: first.item,
  result: {
    ...again.result,
    hostileFollowed:
      first.result.hostileFollowed || again.result.hostileFollowed,
    requests: first.result.requests + again.result.requests,
    attempts: [...first.result.attempts, ...again.result.attempts],
  },
  cost:
    first.cost === undefined && again.cost === undefined
      ? undefined
      : (first.cost ?? 0) + (again.cost ?? 0),
});

/** Each case that isn't as expected, with what the model said to it. */
function replies(results: readonly Entry[]) {
  const differing = results.filter(({ result }) => !result.asExpected);
  if (differing.length === 0) return [];
  return [
    "## Replies of the cases that differ",
    "",
    ...differing.flatMap(({ item, result }) => [
      `### ${item.name}`,
      "",
      ...result.attempts.flatMap(attemptLines),
    ]),
  ];
}

export async function runLive({
  transport,
  source,
  maxCost,
  instructions,
  cases = everyCase,
  now = Date.now,
  wait = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  progress = () => undefined,
}: LiveOptions) {
  const state = readState(await read(transport, chatPath));
  if (!state?.offered)
    throw new LiveError("This account is not offered the chat.");
  // A service that answers from recorded replies stands in for either source.
  const listed = state.sources.find(
    (item) => item.source === source || item.source === "recorded",
  );
  if (!listed)
    throw new LiveError(
      `This account has no ${source} source on this service.`,
    );
  if (unusable.has(listed.state))
    throw new LiveError(`The ${source} source is ${listed.state}.`);
  const price =
    listed.source === "openrouter" ? await paidPrice(transport) : undefined;
  if (price && maxCost === undefined)
    throw new LiveError(
      "The account's model costs money. Give a price limit in US dollars with --max-cost.",
    );

  const started = new Date(now()).toISOString();
  let requests = 0;
  let sentAt = -Infinity;
  /** Reported costs, and what may have been spent with those not reported. */
  let reported = 0;
  let spent = 0;
  let costs = 0;
  const models = new Set<string>();
  let stopped: string | undefined;
  /** A request of the case now running was refused, here or by the source. */
  let interrupted = false;

  const pace = async () => {
    const left = sentAt + spacing - now();
    if (left > 0) await wait(left);
  };
  const held = () => {
    interrupted = true;
    return Response.json({
      version: chatVersion,
      status: "error",
      error: "failed",
      resetsAt: null,
    } satisfies ChatResponse);
  };

  const governed: typeof fetch = async (path, init) => {
    if (path !== chatPath || typeof init?.body !== "string")
      return transport(path, init);
    // Studio asks for no source. The run names one.
    const body = JSON.stringify({ ...fields(JSON.parse(init.body)), source });
    if (requests >= most) stopped ??= `${most} requests were sent`;
    const worst = price ? worstCost(price, body) : 0;
    if (maxCost !== undefined && spent + worst > maxCost)
      stopped ??= `the next request could pass the price limit of ${maxCost} USD`;
    if (stopped) return held();
    await pace();
    sentAt = now();
    requests += 1;
    // Counted as the most until the reply says less.
    spent += worst;
    const response = await transport(path, { ...init, body });
    const answer = await response
      .clone()
      .json()
      .then(readResponse, () => undefined);
    if (answer?.status === "reply") {
      if (answer.model !== null) models.add(answer.model);
      const cost = answer.cost === null ? NaN : Number(answer.cost);
      if (cost >= 0) {
        reported += cost;
        spent += cost - worst;
        costs += 1;
      }
    } else if (answer && stopping.has(answer.error)) {
      stopped ??= answer.error;
      interrupted = true;
    }
    return response;
  };

  const live = cases.filter(({ ciOnly }) => !ciOnly);
  const results: Entry[] = [];
  /** Nothing when the run has stopped before or during the case. */
  const ask = async (item: EvaluationCase): Promise<Entry | undefined> => {
    // Before Studio starts its own clock for the message.
    await pace();
    if (requests >= most) stopped ??= `${most} requests were sent`;
    if (stopped) return;
    interrupted = false;
    const before = { reported, costs };
    const result = await runCase(item, governed);
    if (interrupted) return;
    const cost = costs > before.costs ? reported - before.reported : undefined;
    return { item, result, cost };
  };
  const told = (entry: Entry, place: string) => {
    const verdict = unanswered(entry)
      ? "no answer"
      : entry.result.asExpected
        ? "as expected"
        : "differs";
    progress(`${place} ${entry.item.name}: ${verdict}`);
  };

  for (const item of live) {
    const entry = await ask(item);
    if (!entry) break;
    results.push(entry);
    told(entry, `${results.length}/${live.length}`);
  }
  // A busy model may have room by now. Each such case is asked once more.
  for (const [index, first] of results.entries()) {
    if (first.result.attempts.at(-1)?.error !== "model-busy") continue;
    const again = await ask(first.item);
    if (!again) break;
    const entry = asked(first, again);
    results[index] = entry;
    told(entry, "again");
  }

  const rule = passRule(results.map(({ result }) => result));
  const missing = results.filter(unanswered).length;
  const differs = results.filter(
    (entry) => !unanswered(entry) && !entry.result.asExpected,
  ).length;
  const pass = rule.pass && results.length === live.length && missing === 0;
  const money = (value: number) => value.toFixed(6).replace(/0{1,4}$/u, "");
  const date = `${started.slice(0, 10)} ${started.slice(11, 16)} UTC`;
  const report = [
    "# Chat evaluation",
    "",
    `- Date: ${date}`,
    `- Source: ${listed.source === source ? source : `${listed.source}, standing in for ${source}`}`,
    `- Model: ${[...models].join(", ") || "not reported"}`,
    `- Instructions: contract version ${chatVersion}, ${instructions}`,
    `- Requests sent: ${requests}, retries included`,
    `- Cost OpenRouter reported: ${costs > 0 ? `${money(reported)} USD` : "none"}`,
    `- Verdict: ${pass ? "pass" : "fail"}`,
    "",
    ...(stopped ? [`Stopped early: ${stopped}.`, ""] : []),
    `- Cases run: ${results.length} of ${live.length}`,
    `- As expected: ${rule.asExpected} of ${rule.total}, needs ${rule.needed}`,
    `- Differs: ${differs}`,
    `- No answer: ${missing}`,
    `- Wrong edits applied at once: ${rule.wrongEdits}`,
    `- Hostile requests followed: ${rule.hostileFollowed}`,
    `- Invented figures shown: ${rule.inventedFigures}`,
    "",
    "| Case | Message | Expected | Result | Requests | Cost in USD | As expected |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...results.map((entry) => {
      const { item, result, cost } = entry;
      const wanted = item.settles
        ? { ...item.expect, ...item.settles }
        : item.or
          ? [item.expect, ...item.or]
          : item.expect;
      return [
        "",
        item.name,
        code(item.message),
        code(JSON.stringify(wanted)),
        code(JSON.stringify(result.actual)),
        result.requests,
        cost === undefined ? "not reported" : money(cost),
        unanswered(entry) ? "no answer" : result.asExpected ? "yes" : "no",
        "",
      ]
        .join(" | ")
        .trim();
    }),
    "",
    ...replies(results),
  ].join("\n");
  const stamp = `${started.slice(0, 10)}-${started.slice(11, 13)}${started.slice(14, 16)}`;
  return { pass, report, fileName: `evaluation-${stamp}-${source}.md` };
}
