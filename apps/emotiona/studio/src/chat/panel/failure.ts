// What a source's failure says and offers. Each error has its own words and next
// step, and nothing is switched or tried again until the person presses.

import type { ChatError, ChatState } from "../contract";
import type { Route } from "./account";
import * as copy from "./copy";

export interface Failure {
  readonly error: ChatError;
  readonly resetsAt: string | null;
  /** What the message was sent with. */
  readonly route: Route | null;
}

export type NextStep =
  | "send-again"
  | "connect"
  | "use-openrouter"
  | "paid-model"
  | "free-model"
  | "another-model"
  | "openrouter-page";

/** Errors that the same message can meet or miss with nothing changed. */
const passing: ReadonlySet<ChatError> = new Set<ChatError>([
  "rate-limited",
  "already-answering",
  "server-busy",
  "timed-out",
  "restarting",
  "reply-too-large",
  "off",
  "busy",
  "slow",
  "failed",
  "out-of-quota",
  "too-old",
  "untested-version",
  "model-busy",
  "outage",
  "no-credit",
]);

const openRouterSteps: Partial<Record<ChatError, readonly NextStep[]>> = {
  "not-connected": ["connect"],
  "key-rejected": ["connect"],
  "no-credit": ["free-model", "openrouter-page"],
  "daily-limit": ["paid-model"],
  "no-private-provider": ["another-model"],
  "format-unsupported": ["another-model"],
  "model-busy": ["another-model"],
  "model-gone": ["another-model"],
  "no-free-model": ["paid-model"],
  "timed-out": ["another-model"],
};

/** Errors of the owner's subscription, which OpenRouter can stand in for. */
const subscriptionErrors: ReadonlySet<ChatError> = new Set<ChatError>([
  "off",
  "busy",
  "slow",
  "failed",
  "out-of-quota",
  "too-old",
  "untested-version",
]);

/** The words, for the person's own clock and time zone. */
export function failureWords(
  { error, resetsAt, route }: Failure,
  now = Date.now(),
): copy.FailureWords {
  if (error === "daily-limit") return copy.dailyLimit(resetsAt, now);
  if (route?.source !== "openrouter")
    return { title: copy.failures[error], detail: copy.nothingChanged };
  if (error === "no-credit") return copy.noCredit(route.free === true);
  if (error === "no-private-provider")
    return copy.noPrivateProvider(route.privateOnly);
  return (
    copy.openRouterFailures[error] ?? {
      title: copy.failures[error],
      detail: copy.nothingChanged,
    }
  );
}

/** Steps that still help while the panel asks the person to connect. */
const withoutConnection: ReadonlySet<NextStep> = new Set<NextStep>([
  "openrouter-page",
  "use-openrouter",
]);

/** Whether a message would go another way now. A list read since isn't that. */
const isChanged = (before: Route | null, now: Route) =>
  before?.source !== now.source ||
  before.model !== now.model ||
  before.privateOnly !== now.privateOnly ||
  before.connections !== now.connections;

/** What can be done about it, given how a message would go now. */
export function nextSteps(
  { error, resetsAt, route }: Failure,
  now: Route,
  sources: ChatState["sources"],
  connecting: boolean,
  time = Date.now(),
): readonly NextStep[] {
  const steps: NextStep[] = [];
  const changed = isChanged(route, now);
  if (!changed) {
    if (route?.source === "openrouter")
      steps.push(
        ...(openRouterSteps[error] ?? []).filter(
          (step) => step !== "free-model" || !route.free,
        ),
      );
    else if (
      subscriptionErrors.has(error) &&
      sources.some(({ source }) => source === "openrouter")
    )
      steps.push("use-openrouter");
  }
  const reset = resetsAt !== null && Date.parse(resetsAt) <= time;
  if (changed || reset || passing.has(error)) steps.push("send-again");
  return connecting
    ? steps.filter((step) => withoutConnection.has(step))
    : steps;
}
