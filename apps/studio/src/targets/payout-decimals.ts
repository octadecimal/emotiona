// The shortest round-trip decimal for any binary64 probability fits at this
// scale, including subnormals. Percentage points shift the scale by two.
const PROBABILITY_PLACES = 324;
const PERCENT_PLACES = PROBABILITY_PLACES - 2;
export const WHOLE_PROBABILITY = 10n ** BigInt(PROBABILITY_PLACES);

function decimalUnits(decimal: string, places: number): bigint {
  const [mantissa = "", exponent = "0"] = decimal.split("e");
  const [whole = "", fraction = ""] = mantissa.split(".");
  return (
    BigInt(whole + fraction) *
    10n ** BigInt(places + Number(exponent) - fraction.length)
  );
}

function formatDecimal(value: bigint, places: number): string {
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const digits = magnitude.toString().padStart(places + 1, "0");
  const whole = digits.slice(0, -places);
  const fraction = digits.slice(-places).replace(/0+$/u, "");
  return (negative ? "-" : "") + whole + (fraction ? "." + fraction : "");
}

export function thresholdUnits(threshold: number): bigint {
  return decimalUnits(threshold.toString(), PROBABILITY_PLACES);
}

export function parseOddsPercent(text: string): bigint | null {
  const value = text.trim();
  return /^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/u.test(value) &&
    Number(value) <= 100
    ? decimalUnits(value.replace(/^0+(?=\d)/u, ""), PERCENT_PLACES)
    : null;
}

export function formatOddsPercent(value: bigint): string {
  return formatDecimal(value, PERCENT_PLACES);
}

export function binaryProbability(value: bigint): number {
  return Number(formatDecimal(value, PROBABILITY_PLACES));
}
