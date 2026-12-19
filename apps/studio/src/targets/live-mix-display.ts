import { formatFractionPercent, formatPayout } from "../preferences/format";
import type { DisplayPreferences } from "../preferences/types";
import type { MaximumReturnPolicy } from "../round-contract/maximum-return";
import type { DraftWagerMode } from "../studio-preview/wager-modes";
import { fraction, quotient } from "./allocation-fraction";
import type {
  AllocationFraction,
  LinesAllocationInput,
  LinesAllocationLedger,
} from "./lines-allocation";
import { signal } from "../studio-preview/draft";
import type { StudioDraft, StudioSelection } from "../studio-preview/draft";
import type { MixSelection } from "./live-mix";

export interface TargetDraft {
  readonly targets: LinesAllocationInput;
  readonly wagerModes?: readonly DraftWagerMode[];
  readonly activeWagerModeId?: string;
  readonly wagerTargets?: Readonly<Record<string, LinesAllocationInput>>;
  readonly maximumReturnPolicy?: MaximumReturnPolicy;
}

export type TargetView = "mix" | "features";

const targetViews = new WeakMap<
  StudioDraft<TargetDraft>,
  ReturnType<typeof signal<TargetView>>
>();

export function targetView(draft: StudioDraft<TargetDraft>) {
  const existing = targetViews.get(draft);
  if (existing) return existing;
  const view = signal<TargetView>("mix");
  targetViews.set(draft, view);
  return view;
}

const colors = [
  "#718baa",
  "#6fbfee",
  "#65e0c8",
  "#ad96ef",
  "#f5b867",
  "#fb849c",
];
const decimalPlaces = 6;

export function decimalInput(text: string) {
  const value = text.trim();
  if (!/^(?:\d{1,16}(?:\.\d{0,6})?|\.\d{1,6})$/u.test(value)) {
    throw new RangeError(
      "Enter a nonnegative number with up to six decimal places.",
    );
  }
  const [whole = "", decimal = ""] = value.split(".");
  return fraction(BigInt(whole + decimal), 10n ** BigInt(decimal.length));
}

export function decimalText(
  value: AllocationFraction | null,
  scale = 1n,
  places = decimalPlaces,
) {
  if (!value) return "—";
  const divisor = 10n ** BigInt(places);
  const scaled = value.numerator * scale * divisor;
  const rounded = (scaled * 2n + value.denominator) / (2n * value.denominator);
  const digits = rounded.toString().padStart(places + 1, "0");
  const tail = digits.slice(-places).replace(/0+$/u, "");
  if (rounded === 0n && scaled > 0n)
    return "<0." + "0".repeat(places - 1) + "1";
  return digits.slice(0, -places) + (tail ? "." + tail : "");
}

export function percent(value: AllocationFraction | null) {
  return value ? decimalText(value, 100n) + "%" : "—";
}

export function multiplier(payout: bigint) {
  return decimalText(fraction(payout, 1_000_000n)) + "×";
}

export function rangeLabel(ledger: LinesAllocationLedger, range: number) {
  if (range === -1) return "No win";
  const bucket = ledger.ranges[range];
  if (!bucket) return "";
  const { lower, upper, includesUpper } = bucket.remainder;
  if (lower === 1n) return "Below " + multiplier(upper);
  return (
    multiplier(lower) + (includesUpper ? " to " : " to <") + multiplier(upper)
  );
}

/**
 * Presentation-only formatters for Targets readouts. Standard multiplier
 * display returns the exact `percent` / `multiplier` text; editable inputs
 * never use these.
 */
export interface MixDisplay {
  readonly percent: (value: AllocationFraction | null) => string;
  readonly multiplier: (payout: bigint) => string;
}

export function mixDisplay(display: DisplayPreferences): MixDisplay {
  return {
    percent:
      display.precision === "high"
        ? (value) => formatFractionPercent(value, display)
        : percent,
    multiplier:
      display.unitMode === "multiplier" && display.precision === "standard"
        ? multiplier
        : (payout) => formatPayout(payout, display),
  };
}

export function displayRangeLabel(
  ledger: LinesAllocationLedger,
  range: number,
  format: (payout: bigint) => string = multiplier,
) {
  if (range === -1) return "No win";
  const bucket = ledger.ranges[range];
  if (!bucket) return "";
  const { lower, upper, includesUpper } = bucket.remainder;
  if (lower === 1n) return "Below " + format(upper);
  return format(lower) + (includesUpper ? " to " : " to <") + format(upper);
}

export function rangeColor(range: number) {
  return colors[(range + 1) % colors.length] ?? colors[0];
}

export function targetSelection({
  range,
  payout,
}: MixSelection): StudioSelection {
  return {
    kind: "target",
    id: payout === undefined ? String(range) : range + ":" + payout,
  };
}

export function selectedTarget(
  selection: StudioSelection | null,
): MixSelection | undefined {
  if (selection?.kind !== "target") return undefined;
  const [range, payout] = selection.id.split(":");
  return payout === undefined
    ? { range: Number(range) }
    : { range: Number(range), payout: BigInt(payout) };
}

export function featureContributionSummary(
  targets: LinesAllocationInput,
  totalContribution: AllocationFraction | null,
) {
  const constraints = (targets.roundTargets ?? []).flatMap(
    (request) => request.constraints,
  );
  const visits = constraints.find(
    (c) => !c.scope && c.metric === "visits" && c.relation === "=",
  )?.value;
  const bonus = constraints.find(
    (c) => !c.scope && c.metric === "bonus" && c.relation === "=",
  )?.value;
  const zeroFraction = fraction(0n);
  const freeSpins = bonus ?? zeroFraction;
  const base =
    totalContribution &&
    freeSpins.numerator * totalContribution.denominator <=
      totalContribution.numerator * freeSpins.denominator
      ? fraction(
          totalContribution.numerator * freeSpins.denominator -
            freeSpins.numerator * totalContribution.denominator,
          totalContribution.denominator * freeSpins.denominator,
        )
      : totalContribution;
  const frequency =
    visits && visits.numerator > 0n
      ? Number(visits.denominator) / Number(visits.numerator)
      : undefined;
  const meanAward =
    visits && visits.numerator > 0n && bonus
      ? quotient(bonus, visits)
      : undefined;
  return {
    targeted: Boolean(visits || bonus),
    visits,
    freeSpins,
    base,
    frequency,
    meanAward,
  };
}
