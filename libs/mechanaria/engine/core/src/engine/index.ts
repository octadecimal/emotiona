import type { Fields } from "../contract/index.ts";

/** Where the client is, as the `lifecycle` field holds it. */
export const lifecycles = ["loading", "idle", "waiting", "presenting"] as const;
export type Lifecycle = (typeof lifecycles)[number];

/**
 * The model fields that the engine declares. Blocks never set them. A settled value is
 * what is true, and a shown value is what the player has been shown so far.
 */
export const engineFields: Fields = {
  lifecycle: {
    type: "text",
    about: "One of loading, idle, waiting and presenting.",
    start: "loading",
  },
  "session.currency": {
    type: "text",
    about: "The currency code of all money, as in `USD`.",
    start: "",
  },
  "session.language": {
    type: "text",
    about: "The language of the words and numbers, as in `en`.",
    start: "",
  },
  "rules.betLevels": {
    type: "data",
    about: "The bets the session allows, as money, lowest first.",
    start: [],
  },
  "rules.minimumSpinMs": {
    type: "number",
    about: "The shortest time from a spin to the end of its round.",
    start: 0,
  },
  "rules.autoplay": { type: "boolean", start: false },
  "rules.turbo": { type: "boolean", start: false },
  "settled.bet": {
    type: "money",
    about: "The bet of the round.",
    start: "0",
  },
  "settled.balance": { type: "money", start: "0" },
  "settled.win": {
    type: "money",
    about: "What the whole round pays.",
    start: "0",
  },
  "shown.bet": { type: "money", start: "0" },
  "shown.balance": { type: "money", start: "0" },
  "shown.win": { type: "money", start: "0" },
  "round.events": {
    type: "data",
    about:
      "Every event of the recorded round, with its amounts in minor units.",
    start: [],
  },
  "round.cursor": {
    type: "number",
    about: "How many of its events have been shown.",
    start: 0,
  },
};
