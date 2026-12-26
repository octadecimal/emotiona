// The account's OpenRouter: its connection, its settings and the live models.
// The service answers; the browser itself asks OpenRouter for nothing.

import { reportUnauthenticated } from "../../auth/client";
import { mismatch } from "../schema";
import type { Schema } from "../schema";

const path = "/api/studio/chat/openrouter";

export interface Connection {
  /** Whether this account can start to connect. */
  readonly available: boolean;
  readonly connected: boolean;
  /** How the latest sign-in stands. It isn't whether the account is connected. */
  readonly attempt:
    "none" | "waiting" | "connected" | "refused" | "failed" | "expired";
}

export interface Settings {
  /** Null when the person never chose, so the default model answers. */
  readonly model: string | null;
  readonly privateOnly: boolean;
}

export interface Model {
  readonly id: string;
  readonly name: string;
  readonly free: boolean;
  /** US dollars, as decimals: the most a token in, a token out and a request cost. */
  readonly promptPrice: string;
  readonly completionPrice: string;
  readonly requestPrice: string;
}

export interface Offer {
  /** Who answers without a choice: a paid model, or a free one in its place. */
  readonly defaultModel: string | null;
  /** What the service adds to each message, for an estimate. */
  readonly addedCharacters: number;
  /** The newest first. */
  readonly models: readonly Model[];
}

const text = { type: "string" };
const flag = { type: "boolean" };
const textOrNull = { anyOf: [text, { type: "null" }] };
const shape = (properties: Record<string, Schema>): Schema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const connectionShape = shape({
  available: flag,
  connected: flag,
  attempt: {
    type: "string",
    enum: ["none", "waiting", "connected", "refused", "failed", "expired"],
  },
});
const settingsShape = shape({ model: textOrNull, privateOnly: flag });
const offerShape = shape({
  defaultModel: textOrNull,
  addedCharacters: { type: "integer" },
  models: {
    type: "array",
    items: shape({
      id: text,
      name: text,
      free: flag,
      promptPrice: text,
      completionPrice: text,
      requestPrice: text,
    }),
  },
});

/** The answer, or undefined when none of the right shape came. */
async function ask<T>(
  schema: Schema,
  action: string,
  body?: object,
): Promise<T | undefined> {
  try {
    const response = await fetch(
      `${path}${action}`,
      body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    if (response.status === 401) reportUnauthenticated();
    if (!response.ok) return undefined;
    const answer: unknown = await response.json();
    return mismatch(schema, answer) === null ? (answer as T) : undefined;
  } catch {
    return undefined;
  }
}

export const readConnection = () => ask<Connection>(connectionShape, "");

/** The address to sign in at. It is never stored or logged. */
export async function startConnecting(): Promise<string | undefined> {
  const started = await ask<{ readonly url: string }>(
    shape({ url: text }),
    "/start",
    {},
  );
  const protocol = started && URL.parse(started.url)?.protocol;
  return protocol === "https:" || protocol === "http:"
    ? started?.url
    : undefined;
}

export const cancelConnecting = () =>
  ask<Connection>(connectionShape, "/cancel", {});

export const disconnect = () =>
  ask<Connection>(connectionShape, "/disconnect", {});

export const readSettings = () => ask<Settings>(settingsShape, "/settings");

export const saveSettings = ({ model, privateOnly }: Settings) =>
  ask<Settings>(settingsShape, "/settings", { model, privateOnly });

export const readOffer = () => ask<Offer>(offerShape, "/models");
