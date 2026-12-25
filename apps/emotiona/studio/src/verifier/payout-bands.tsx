import { WAGER_UNITS, type PayoutBandId } from "@emotiona/consumer";

export const PAYOUT_BANDS: Record<
  PayoutBandId,
  { readonly label: string; readonly color: string }
> = {
  zero: { label: "0×", color: "var(--color-bucket-0)" },
  "sub-1x": { label: "under 1×", color: "var(--color-bucket-1)" },
  "1x-2x": { label: "1× to 2×", color: "var(--color-bucket-2)" },
  "2x-5x": { label: "2× to 5×", color: "var(--color-bucket-3)" },
  "5x-20x": { label: "5× to 20×", color: "var(--color-bucket-4)" },
  "20x-plus": { label: "20× or more", color: "var(--color-bucket-5)" },
};

export function payoutBandLabel(band: PayoutBandId, wager: bigint): string {
  const label = PAYOUT_BANDS[band].label;
  return band !== "zero" && wager !== WAGER_UNITS ? `${label} cost` : label;
}

export function payoutBand(payout: bigint, wager: bigint): PayoutBandId {
  if (payout === 0n) return "zero";
  if (payout < wager) return "sub-1x";
  if (payout < 2n * wager) return "1x-2x";
  if (payout < 5n * wager) return "2x-5x";
  if (payout < 20n * wager) return "5x-20x";
  return "20x-plus";
}

export function PayoutSwatch({ band }: { readonly band: PayoutBandId }) {
  return (
    <span
      className="ui-swatch"
      aria-hidden="true"
      style={{ background: PAYOUT_BANDS[band].color }}
    />
  );
}
