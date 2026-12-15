import { requireContract } from "./errors";

export interface Fraction {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

const unsignedDecimal = /^(?:0|[1-9][0-9]*)(?![\s\S])/u;
const rational = /^(0|-?[1-9][0-9]*)\/([1-9][0-9]*)(?![\s\S])/u;

export function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

export function gcd(left: bigint, right: bigint): bigint {
  while (right !== 0n) [left, right] = [right, left % right];
  return abs(left);
}

export function bitLength(value: bigint): number {
  return value === 0n ? 0 : abs(value).toString(2).length;
}

export function boundedInteger(value: bigint, path = "", bits = 2048): bigint {
  requireContract(
    bitLength(value) <= bits,
    path,
    "The integer exceeds the arithmetic limit.",
  );
  return value;
}

export function parseUnsignedDecimal(
  input: string,
  path = "",
  bits = 2048,
): bigint {
  requireContract(
    input.length <= Math.ceil(bits * Math.LOG10E * Math.LN2) &&
      unsignedDecimal.test(input),
    path,
    "Use a bounded unsigned decimal integer.",
  );
  return boundedInteger(BigInt(input), path, bits);
}

export function parseFraction(input: string, path = ""): Fraction {
  requireContract(
    input.length <= 1236,
    path,
    "The fraction exceeds the arithmetic limit.",
  );
  const match = rational.exec(input);
  const [, numeratorText, denominatorText] = match ?? [];
  requireContract(
    numeratorText && denominatorText,
    path,
    "Use a reduced exact fraction.",
  );
  const negative = numeratorText.startsWith("-");
  const magnitude = parseUnsignedDecimal(
    negative ? numeratorText.slice(1) : numeratorText,
    path,
  );
  const numerator = negative ? -magnitude : magnitude;
  const denominator = parseUnsignedDecimal(denominatorText, path);
  requireContract(
    gcd(numerator, denominator) === 1n,
    path,
    "Use a reduced exact fraction.",
  );
  return { numerator, denominator };
}

export function fraction(numerator: bigint, denominator = 1n): Fraction {
  boundedInteger(numerator);
  boundedInteger(denominator);
  requireContract(
    denominator > 0n,
    "",
    "The fraction needs a positive denominator.",
  );
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

export function formatFraction({ numerator, denominator }: Fraction): string {
  const reduced = fraction(numerator, denominator);
  return `${reduced.numerator}/${reduced.denominator}`;
}

export function compareFractions(a: Fraction, b: Fraction): number {
  const difference = boundedInteger(
    boundedInteger(a.numerator * b.denominator) -
      boundedInteger(b.numerator * a.denominator),
  );
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function subtractFractions(a: Fraction, b: Fraction): Fraction {
  return fraction(
    boundedInteger(a.numerator * b.denominator) -
      boundedInteger(b.numerator * a.denominator),
    a.denominator * b.denominator,
  );
}

/** Parse an ungrouped, unsigned decimal into exact scaled units. */
export function parseDecimalUnits(
  input: string,
  places: number,
  max: number,
  separator: "." | "," = ".",
  path = "",
): number {
  requireContract(
    Number.isInteger(places) &&
      places >= 0 &&
      places <= 15 &&
      Number.isSafeInteger(max) &&
      max >= 0,
    path,
    "Use a valid decimal precision and maximum.",
    "invalid_draft",
  );
  const parts = (separator === "," ? input.replace(",", ".") : input).split(
    ".",
  );
  const [whole, tail = ""] = parts;
  requireContract(
    input.length <= 32 &&
      (separator === "." || !input.includes(".") || !input.includes(",")) &&
      parts.length <= 2 &&
      whole &&
      /^[0-9]+(?![\s\S])/u.test(whole) &&
      (/^[0-9]+(?![\s\S])/u.test(tail) || parts.length === 1) &&
      tail.length <= places,
    path,
    places === 0
      ? "Enter whole ungrouped digits."
      : `Enter an ungrouped number with at most ${places} decimal places.`,
    "invalid_draft",
  );
  const scaled = BigInt(whole + tail.padEnd(places, "0"));
  requireContract(
    scaled <= BigInt(max),
    path,
    "The value exceeds the allowed maximum.",
    "invalid_draft",
  );
  return Number(scaled);
}

export function formatDecimalUnits(
  units: number,
  places: number,
  separator: "." | "," = ".",
): string {
  requireContract(
    Number.isSafeInteger(units) &&
      units >= 0 &&
      Number.isInteger(places) &&
      places >= 0 &&
      places <= 15,
    "",
    "Use nonnegative safe units and a valid decimal precision.",
    "invalid_draft",
  );
  if (places === 0) return String(units);
  const digits = String(units).padStart(places + 1, "0");
  const tail = digits.slice(-places).replace(/0+$/u, "");
  return digits.slice(0, -places) + (tail ? separator + tail : "");
}
