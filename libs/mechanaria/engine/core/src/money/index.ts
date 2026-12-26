/**
 * The digits after the point where ISO 4217 has others than two. `Intl` is not asked,
 * because it writes some currencies, such as IDR, with fewer digits than their minor
 * unit has, and the amount would read as a hundred times as much.
 */
const minorDigits: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries({
    0: "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF",
    3: "BHD IQD JOD KWD LYD OMR TND",
    4: "CLF UYW",
  }).flatMap(([digits, currencies]) =>
    currencies.split(" ").map((currency) => [currency, Number(digits)]),
  ),
);

/**
 * An amount in whole minor units as the player reads it, as in `$3.00` for `"300"`.
 * Empty while the session has no language or no currency yet.
 */
export function formatMoney(
  amount: string,
  { currency, language }: { currency: string; language: string },
): string {
  if (currency === "" || language === "") return "";
  const digits = minorDigits[currency] ?? 2;
  const padded = amount.padStart(digits + 1, "0");
  const point = padded.length - digits;
  // As text, so that no digit is lost in a floating-point number.
  const units = `${padded.slice(0, point)}.${padded.slice(point)}`;
  return new Intl.NumberFormat(language, {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(units as Intl.StringNumericLiteral);
}
