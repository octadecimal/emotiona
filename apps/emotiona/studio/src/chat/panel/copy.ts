// The chat's words, in one place so they are easy to change.

import type { ChatError, ChatState } from "../contract";

/**
 * Why the instant figure can be far from the target: Studio measures it before
 * the stops are weighted. Nothing to say when the two match.
 */
export function rtpNote(natural: number, target: number): string | null {
  if (Math.abs(natural - target) < 0.005) return null;
  return `Natural RTP counts every reel stop as equally likely. The finished game is fitted to your ${target}% target.`;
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
export const notUnderstood =
  "Studio couldn't understand the reply. Nothing changed.";
export const later =
  "Studio can't act on this kind of reply yet. Nothing changed.";
export const nothingChanged = "Nothing changed.";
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
