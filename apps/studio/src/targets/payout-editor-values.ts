import type { PayoutDraftView } from "./payout-draft";
import { MAX_COUNT } from "./service";
import type { Bucket } from "./service";

export type PayoutEditorField = "odds" | "quotas";

export const fieldNames = { odds: "draw odds", quotas: "quota" };
export const bucketColors = [
  "#64748a",
  "#60e4c7",
  "#5ebef2",
  "#6789fd",
  "#a18aff",
  "#ed91ce",
  "#ffbd7d",
  "#ffbd7d",
  "#ffbd7d",
] as const;

const microPoints = 1_000_000;
const oddsRanges = [
  { below: 0.01, step: 100, radius: 5_000 },
  { below: 0.1, step: 1_000, radius: 20_000 },
  { below: 0.25, step: 1_000, radius: 50_000 },
  { below: 0.5, step: 1_000, radius: 100_000 },
  { below: 1, step: 5_000, radius: 250_000 },
  { below: 2, step: 10_000, radius: 500_000 },
  { below: 5, step: 10_000, radius: 1_000_000 },
  { below: 10, step: 50_000, radius: 2_500_000 },
];
const quotaRanges = [
  { below: 200, radius: 50 },
  { below: 1000, radius: 200 },
  { below: 3000, radius: 500 },
  { below: 10000, radius: 1000 },
  { below: 30000, radius: 2500 },
];

export function oddsText(text: string) {
  if (!/^\d+(?:\.\d+)?$/u.test(text)) return text;
  const [whole, fraction = ""] = text.split(".");
  return `${whole}.${fraction.padEnd(3, "0")}`;
}

export function sliderText(field: PayoutEditorField, value: number) {
  return field === "odds"
    ? oddsText((value / microPoints).toFixed(6).replace(/\.?0+$/u, ""))
    : String(value);
}

export function sliderRange(
  view: PayoutDraftView,
  field: PayoutEditorField,
  bucket: Bucket,
) {
  const entries = view[field];
  if (!entries) return null;
  const text = entries[bucket];
  const value = Number(text);
  if (
    view.issues.some(
      (issue) =>
        issue.field === field &&
        issue.bucket === bucket &&
        issue.code === "invalid-entry",
    )
  ) {
    return null;
  }

  const isOdds = field === "odds";
  const scale = isOdds ? microPoints : 1;
  const balance = isOdds ? view.oddsBalance : view.quotaBalance;
  const hasQuota = (index: Bucket) => Number(view.quotas?.[index]) > 0;
  const minimum = isOdds && hasQuota(bucket) ? 1 : 0;
  const at = Math.round(value * scale);
  const zero = Number(entries[0]);
  const maximum = isOdds ? 100 * scale : MAX_COUNT;
  const autoMaximum =
    balance === "auto" && bucket !== 0 && entries[0].trim() !== "" && zero >= 0
      ? Math.floor((value + zero) * scale + 1e-7) -
        (isOdds && hasQuota(0) ? 1 : 0)
      : maximum;
  const upper = Math.min(maximum, autoMaximum);
  if (at < minimum || at > upper) return null;

  const { step, radius } = isOdds
    ? (oddsRanges.find(({ below }) => value < below) ?? {
        step: 100_000,
        radius: 5_000_000,
      })
    : {
        step: 1,
        radius: quotaRanges.find(({ below }) => value < below)?.radius ?? 5000,
      };
  const min = at - Math.floor(Math.min(at - minimum, radius) / step) * step;
  const max = at + Math.floor(Math.min(upper - at, radius) / step) * step;
  return min === max ? null : { min, max, step, at, scale, opening: text };
}

export type PayoutSliderRange = NonNullable<ReturnType<typeof sliderRange>>;
