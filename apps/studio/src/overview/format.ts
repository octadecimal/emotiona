const integer = new Intl.NumberFormat("en-US");
const rate = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const ratio = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 3,
});
const rareRatio = new Intl.NumberFormat("en-US", {
  maximumSignificantDigits: 3,
});

export const count = (value: number | bigint) => integer.format(value);
export const percent = (value: number | null) =>
  value === null ? "Unavailable" : `${rate.format(value)}%`;
export const times = (value: number | null) =>
  value === null ? "Unavailable" : `${rate.format(value)}×`;
export const points = (value: number | null) =>
  value === null ? "Unavailable" : `${rate.format(value)} pp`;

export function share(part: number, total: number): number | null {
  return total === 0 ? null : (100 * part) / total;
}

export function shareLabel(value: number | null) {
  if (value === null) return "Unavailable";
  const format = value > 0 && value < 0.001 ? rareRatio : ratio;
  return `${format.format(value)}%`;
}
