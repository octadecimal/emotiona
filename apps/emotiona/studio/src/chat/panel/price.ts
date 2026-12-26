// What a message costs, in words. An estimate is always marked as one, and a
// reported cost is OpenRouter's own.

import type { Model } from "./openrouter-client";

/** Prose has about four characters a token, and JSON fewer. */
const charactersPerToken = 3;
/** A usual reply, a little thinking included. */
export const usualReplyTokens = 1_000;

/** US dollars, short: "$0.0042", "$0.30", "$1.25". */
export function dollars(amount: number, digits = 2): string {
  if (amount <= 0) return "$0";
  if (amount < 0.0001) return "less than $0.0001";
  const short = String(Number(amount.toPrecision(digits)));
  return amount >= 1 || !/\.\d\d/u.test(short)
    ? `$${amount.toFixed(2)}`
    : `$${short}`;
}

/** What one message of this many characters costs with a usual reply. */
export function estimate(model: Model, characters: number): number {
  return (
    (characters / charactersPerToken) * Number(model.promptPrice) +
    usualReplyTokens * Number(model.completionPrice) +
    Number(model.requestPrice)
  );
}

/** The model's prices, as the list gives them. */
export function priceLine(model: Model): string {
  const million = (price: string) => dollars(Number(price) * 1e6, 3);
  const each = Number(model.requestPrice);
  return `${million(model.promptPrice)} in, ${million(model.completionPrice)} out per million tokens${
    each > 0 ? `, and ${dollars(each, 3)} a message` : ""
  }`;
}
