import { createPayoutDraft, inspectPayoutDraft } from "./payout-draft";
import { bucketLabels } from "./payout-labels";
import { BUCKETS } from "./payout-projections";
import type { RunSpec } from "./service";

const wholeNumber = new Intl.NumberFormat("en-US");

export function payoutChanges(
  baseline: RunSpec,
  draft: Pick<RunSpec, "thresholds"> & {
    mode: RunSpec["quotas"]["mode"];
    counts: readonly string[];
  },
  fittedBaseline: readonly number[] | null,
  derived: { odds: boolean; quotas: boolean },
): string[] {
  const changes: string[] = [];
  if (
    draft.thresholds.some(
      (value, bucket) => value !== baseline.thresholds[bucket],
    )
  ) {
    const before = inspectPayoutDraft(createPayoutDraft(baseline)).odds;
    const after = inspectPayoutDraft(
      createPayoutDraft({ ...baseline, thresholds: draft.thresholds }),
    ).odds;
    for (const bucket of BUCKETS) {
      if (before[bucket] !== after[bucket]) {
        changes.push(
          `${bucketLabels[bucket]} odds ${before[bucket]}% → ${after[bucket]}%${bucket === 0 && derived.odds ? " (auto-balanced)" : ""}`,
        );
      }
    }
  }
  if (draft.mode !== baseline.quotas.mode) {
    changes.push(
      draft.mode === "fixed"
        ? "Quotas changed from fitted to explicit"
        : "Quotas changed from explicit to fitted",
    );
  }
  const baselineCounts =
    baseline.quotas.mode === "fixed" ? baseline.quotas.counts : fittedBaseline;
  if (draft.mode === "fixed" && baselineCounts) {
    for (const bucket of BUCKETS) {
      const before = baselineCounts[bucket];
      const text = draft.counts[bucket]?.trim();
      if (!text) continue;
      const after = Number(text);
      if (before !== undefined && Number.isInteger(after) && before !== after) {
        changes.push(
          `${bucketLabels[bucket]} quota ${wholeNumber.format(before)} → ${wholeNumber.format(after)}${bucket === 0 && derived.quotas ? " (auto-balanced)" : ""}`,
        );
      }
    }
  }
  return changes;
}
