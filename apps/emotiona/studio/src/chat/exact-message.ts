// What the person typed, read without any help from the model. Only the fixed
// forms are understood, and a symbol is matched by its whole name.

import type { LinesSymbol } from "../model/lines-draft";
import { pluralizeSymbol } from "../model/symbol-label";

/** A message in one of the forms that can apply at once. */
export interface ExactMessage {
  readonly count: number;
  /** As typed, without the lead word, count, verb or award. */
  readonly award: string;
  /** Usually one reading. A lone "x" may be a times sign or part of a name. */
  readonly names: readonly string[];
}

/*
 * Without the `u` flag, case-insensitive matching never lets a look-alike such
 * as a long s or a Kelvin sign stand for an ASCII letter.
 */
const lead = /^(?:make|set|change)$/i;
const verb = /^(?:pays?|to)$/i;
const countToken = /^([1-9][0-9]?)([x×])?$/i;
const awardToken = /^((?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,6})?)[x×]?$/i;
const marker = /^[x×]$/i;

/** Anything invisible, or any space other than the ordinary one. */
const hidden = /[\p{C}\p{Default_Ignorable_Code_Point}]|[^\P{Z} ]/u;

/**
 * The count, name and award of a message such as "set 5 × cherry to 10×", or
 * null when the message holds anything more, less or else.
 */
export function readExactMessage(message: string): ExactMessage | null {
  const trimmed = message.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (hidden.test(trimmed)) return null;
  const tokens = trimmed.split(/ +/);
  if (lead.test(tokens[0] ?? "")) tokens.shift();
  const first = countToken.exec(tokens.shift() ?? "");
  const award = awardToken.exec(tokens.pop() ?? "")?.[1];
  if (!verb.test(tokens.pop() ?? "")) return null;
  if (!first || award === undefined || !/[1-9]/.test(award)) return null;
  const names = [tokens.join(" ")];
  if (first[2] === undefined && marker.test(tokens[0] ?? ""))
    names.push(tokens.slice(1).join(" "));
  const named = names.filter((name) => name !== "");
  if (named.length === 0) return null;
  return { count: Number(first[1]), award, names: named };
}

/** Equal but for case and runs of spaces: what counts as typing a name. */
const strict = (name: string) =>
  name.normalize("NFC").toLowerCase().replace(/ +/g, " ").trim();

/** Letters of other scripts that look like Latin ones. */
const lookAlikes = new Map(
  Object.entries({
    а: "a",
    в: "b",
    е: "e",
    к: "k",
    м: "m",
    н: "h",
    о: "o",
    р: "p",
    с: "c",
    т: "t",
    у: "y",
    х: "x",
    і: "i",
    ј: "j",
    ѕ: "s",
    ԁ: "d",
    ԛ: "q",
    ԝ: "w",
    ӏ: "l",
    α: "a",
    β: "b",
    ε: "e",
    ζ: "z",
    η: "h",
    ι: "i",
    κ: "k",
    μ: "m",
    ν: "v",
    ο: "o",
    ρ: "p",
    τ: "t",
    υ: "y",
    χ: "x",
    ı: "i",
    ɑ: "a",
    ɡ: "g",
  }),
);

/** Signs that read as a times sign, which the fixed forms take for an "x". */
const timesSigns = /[×╳✕-✘❌❎⤫⤬⨉⨯-⨱\u{1F5D9}]/gu;

/**
 * Much looser than a typed name, and only ever used to refuse or to explain.
 * Words stay apart by single spaces.
 */
const loose = (name: string) =>
  [
    ...name
      .normalize("NFKC")
      // A capital Nu looks like N, though its small letter looks like v.
      .replace(/\u039d/g, "n")
      .toLowerCase()
      // Braille's blank shows as a space but counts as a symbol.
      .replace(/\u2800/g, " ")
      .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
      .replace(timesSigns, "x"),
  ]
    .map((character) => lookAlikes.get(character) ?? character)
    .join("")
    // A capital I, a small L and a one look alike, as do O and zero.
    .replace(/[i1|]/g, "l")
    .replace(/0/g, "o")
    .replace(/[\p{White_Space}\p{C}]+/gu, " ")
    .trim();

/** Two names that agree here are too close to choose between. */
const alikeKey = (name: string) => loose(name).replace(/ /g, "");

/** A name in the singular and the plural. */
const forms = (name: string) => [name, pluralizeSymbol(name, 2)];

export type NamedSymbol =
  | { readonly kind: "one"; readonly symbol: LinesSymbol }
  | { readonly kind: "none"; readonly typed: string }
  | {
      readonly kind: "several";
      readonly typed: string;
      readonly symbols: readonly LinesSymbol[];
    };

/** Which enabled symbol the typed name is, if it can only be one. */
export function namedSymbol(
  symbols: readonly LinesSymbol[],
  names: readonly string[],
): NamedSymbol {
  const enabled = symbols.filter((symbol) => symbol.enabled);
  const typed = names.map(strict);
  const exact = enabled.filter(({ name }) =>
    forms(name).some((form) => typed.includes(strict(form))),
  );
  const shown = names.at(-1) ?? "";
  if (exact.length === 0) return { kind: "none", typed: shown };
  const close = new Set(
    [...names, ...exact.flatMap(({ name }) => forms(name))].map(alikeKey),
  );
  const alike = enabled.filter(({ name }) =>
    forms(name).some((form) => close.has(alikeKey(form))),
  );
  const [symbol] = exact;
  return symbol && alike.length === 1
    ? { kind: "one", symbol }
    : { kind: "several", typed: shown, symbols: alike };
}

/** Whether a message that fits no form still mentions this name. */
export function mentions(message: string, name: string) {
  const words = (text: string) =>
    ` ${loose(text)
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
      .trim()} `;
  const said = words(message);
  return forms(name).some((form) => said.includes(words(form)));
}
