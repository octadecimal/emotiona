// The chat's words, in one place so they are easy to change.

import type { ChatError, ChatState, WorkerState } from "../contract";
import type { Flow } from "./account";

/** What every instant figure leaves out, and what the finished game is fitted to. */
export const naturalNote = (name: string, target: string) =>
  `${name} counts every reel stop as equally likely. The finished game is fitted to your ${target} target.`;

/**
 * Why the instant figure can be far from the target: Studio measures it before
 * the stops are weighted. Nothing to say when the two match.
 */
export function rtpNote(natural: number, target: number): string | null {
  if (Math.abs(natural - target) < 0.005) return null;
  return naturalNote("Natural RTP", `${target}%`);
}

export function lockNote(names: readonly string[]) {
  const [first] = names;
  if (names.length === 1 && first)
    return `${first} is now locked, so a rebalance keeps it.`;
  const listed =
    names.length > 3
      ? `These ${names.length} awards`
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${listed} are now locked, so a rebalance keeps them.`;
}

export const cancelled = "Cancelled. Nothing changed.";
export const discarded = "Discarded. Nothing changed.";
export const noOpenGame =
  "Open a game to ask about its figures or make changes. Here you can describe a new game.";
export const notUnderstood =
  "Studio couldn't understand the reply. Nothing changed.";
export const nothingChanged = "Nothing changed.";

export const aboutGame = "About this game";
export const noFigures = "No instant figures for this game";
export const nothingToCompare = "There is no applied proposal to compare with.";
export const changedSince =
  "The game changed after you asked. These are its figures from before that.";

export const whichOne = "Which did you mean?";
export const noChoice =
  "Studio found no award values this game can take. Type the exact value.";
export const declined = "Never mind";
export const unreachable =
  "Studio couldn't reach the server. Check your connection and send again.";

export const failures: Readonly<Record<ChatError, string>> = {
  "invalid-request": "Studio couldn't send that message.",
  "message-too-long":
    "That message is too long. Keep it under 2,000 characters.",
  "too-large": "This game is too large to send to the chat.",
  "not-offered": "The chat isn't available for this account.",
  "rate-limited": "Too many messages. Wait a minute, then send again.",
  "already-answering": "Studio is still answering your last message.",
  "server-busy": "The chat is busy. Try again shortly.",
  "timed-out": "The reply took too long, so it was stopped.",
  restarting: "The server restarted. Send your message again.",
  "reply-too-large": "The reply was too large to read.",
  off: "Your PC isn't reachable. Turn it on, or connect OpenRouter.",
  busy: "Your PC is still answering another message. Try again shortly.",
  slow: "Your subscription is taking too long. Try again.",
  failed: "Your subscription failed. Try again, or connect OpenRouter.",
  "out-of-quota":
    "Your subscription allowance is used up. Connect OpenRouter to keep going.",
  "too-old":
    "The chat worker on your PC is too old. Update it, then try again.",
  "untested-version":
    "The command line version on your PC hasn't been tested. Update the worker or the command line.",
  "not-connected": "No model source is connected yet.",
  "key-rejected": "OpenRouter rejected your key. Connect again.",
  "no-credit": "Your OpenRouter account has no credit left.",
  "daily-limit": "The free model's daily request limit is reached.",
  "no-private-provider":
    "No private provider will answer with this model. Choose another model.",
  "format-unsupported":
    "This model can't reply in Studio's format. Choose another model.",
  "model-busy": "The model is busy. Try again shortly.",
  "model-gone": "That model is no longer offered. Choose another.",
  "no-free-model": "No free model can answer right now. Choose a paid model.",
  outage: "The model service is down. Try again later.",
};

export const sourceNames: Readonly<
  Record<ChatState["sources"][number]["source"], string>
> = {
  subscription: "Your subscription",
  openrouter: "OpenRouter",
  recorded: "Recorded replies",
};

/** What a change does to an award that has a rule of its own. */
export const ruleNote = (
  policy: "Bounded" | "Preferred" | "Disabled",
  award: string,
) =>
  policy === "Disabled"
    ? `${award} pays nothing now. This turns the award on.`
    : `This replaces the ${policy} rule on ${award}.`;

export interface FailureWords {
  readonly title: string;
  readonly detail: string;
}

/** OpenRouter's failures. The ones with values in them have their own function. */
export const openRouterFailures: Readonly<
  Partial<Record<ChatError, FailureWords>>
> = {
  "not-connected": {
    title: "OpenRouter isn't connected",
    detail: "Nothing changed. Connect it, then send again.",
  },
  "key-rejected": {
    title: "OpenRouter no longer accepts your key",
    detail:
      "Nothing changed. The key expired, or was turned off or deleted at OpenRouter. Connect again to get a new one.",
  },
  "format-unsupported": {
    title: "This model can't reply in Studio's format",
    detail: "Nothing changed. Choose another model.",
  },
  "model-busy": {
    title: "The model is busy",
    detail: "Nothing changed. Send again in a moment, or choose another model.",
  },
  "model-gone": {
    title: "The model you chose is no longer offered",
    detail: "Nothing changed. Studio doesn't pick another for you.",
  },
  "no-free-model": {
    title: "No free model can answer right now",
    detail:
      "Nothing changed. You can choose a paid model; it bills to your OpenRouter account.",
  },
  "timed-out": {
    title: "The model took too long, so it was stopped",
    detail:
      "Nothing changed. A paid model may still charge for the message. Send again, or choose another model.",
  },
  outage: {
    title: "OpenRouter isn't answering",
    detail: "Nothing changed. Try again later.",
  },
  failed: {
    title: "OpenRouter refused the message",
    detail:
      "Nothing changed. A rule of your OpenRouter account may have stopped it.",
  },
};

/** An account that owes OpenRouter can't use a free model either. */
export function noCredit(free: boolean): FailureWords {
  return {
    title: "There is no OpenRouter credit left for this",
    detail: `Nothing changed. Add credit at OpenRouter or raise your key's limit there${free ? "" : ", or use a free model"}.`,
  };
}

export function noPrivateProvider(privateOnly: boolean): FailureWords {
  return {
    title: "No private provider will answer with this model",
    detail: privateOnly
      ? "Nothing changed. “Private models only” is on and stays on. Choose another model, or turn it off in the source menu."
      : "Nothing changed. The privacy settings of your OpenRouter account rule this model out. Choose another model.",
  };
}

/** Such as "5:00 PM PST", in the person's own time zone. */
const clock = (time: number) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(time);

function fromNow(milliseconds: number) {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  const hours = Math.round(minutes / 60);
  if (minutes < 60)
    return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export function dailyLimit(resetsAt: string | null, now: number): FailureWords {
  const time = resetsAt === null ? Number.NaN : Date.parse(resetsAt);
  const reset = Number.isNaN(time)
    ? "Free requests reset once a day; OpenRouter didn't say when."
    : time <= now
      ? "Free requests have reset since."
      : `Free requests reset at ${clock(time)}, in ${fromNow(time - now)}.`;
  return {
    title: "The free model's daily request limit is reached",
    detail: `Nothing changed. ${reset} To keep going now, switch to a paid model; it bills to your OpenRouter account.`,
  };
}

/** In the empty field, while the free model is used up. */
export function limitPlaceholder(resetsAt: string | null) {
  const time = resetsAt === null ? Number.NaN : Date.parse(resetsAt);
  return Number.isNaN(time)
    ? "Free limit reached"
    : `Free limit reached · resets at ${clock(time)}`;
}

/** Decision 13's notice, when connecting and beside the model choice. */
export const freeNotice = "Free models may log what you send or train on it.";

/** Said before connecting. `free` is whether a free model stands in now. */
export const defaultNote = (free: boolean | undefined) =>
  free
    ? "The default model is free now."
    : "The default model is paid from your own OpenRouter credit, about a tenth of a cent a message; free models are in the menu.";

/** `chosen` is whether the person picked the model. */
export function connectedNote(free: boolean | undefined, chosen: boolean) {
  const which =
    free === undefined
      ? ""
      : free
        ? " on a free model"
        : chosen
          ? " on the paid model you chose"
          : " on the default paid model";
  return `Connected to OpenRouter${which}. Paid models bill to your own OpenRouter account. ${free === false ? "" : `${freeNotice} `}Change or disconnect from the model button above.`;
}

export const connectEndings: Readonly<
  Record<Extract<Flow, { readonly kind: "ended" }>["why"], string>
> = {
  refused: "Not connected. OpenRouter came back without an approval.",
  failed: "OpenRouter didn't connect. Start again.",
  expired: "The sign-in took longer than 10 minutes, so it ended. Start again.",
  lost: "The sign-in ended before it finished. Start again.",
  "not-started":
    "Studio couldn't start the sign-in. Check your connection and try again.",
  disconnected:
    "Disconnected, and Studio deleted its copy of your key. The key itself works until it expires.",
};

/** OpenRouter's page of keys, where a person sees, limits and deletes them. */
export const openRouterKeys = "https://openrouter.ai/keys";

export const cancelledPaid = `${cancelled} A paid model may still charge for the message.`;
export const cancelledByDisconnect =
  "Stopped, because you disconnected OpenRouter. Nothing changed.";

export const subscriptionStates: Readonly<Record<WorkerState, string>> = {
  ready: "",
  off: "PC not reachable",
  busy: "Busy",
  slow: "Slow",
  failed: "Failed",
  "out-of-quota": "Used up",
  "too-old": "Needs an update",
  "untested-version": "Needs an update",
};

/** Said when Studio adds a rebalance to what was asked. */
export const impliedRebalance =
  "Studio also rebalances, because you asked for a target the game already has.";

/** How the model is told of a described game: first, then what became of it. */
export const notCreated = "Described, not created:";
export const createdFrom = "Created as a new game:";
export const replacedWith = "Replaced the open game with:";

/** Titles the change that put a described game in the open one's place. */
export const replacedGame = "Replaced this game";

/** Said of a described game whose payout mix Studio can't promise yet. */
export const unproven =
  "Not proven yet: Studio's feasibility check needs Optimize to find the payouts for this mix.";

/** Said while an inspector edit waits, when a card would change the game. */
export const pendingFirst = "Apply or discard your unapplied edit first.";
