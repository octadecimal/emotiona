import { resolveActiveTargets } from "../model/active-targets";
import type { StudioDraft } from "../model/draft";
import { buildAllocationLedger } from "../model/lines-allocation";
import type { LinesAllocationInput } from "../model/lines-allocation";
import type { LinesDraft } from "../model/lines-draft";
import { featureContributionSummary } from "../model/live-mix-display";
import type { StageEvidence } from "../model/registry";
import { featureTargetProblems, targetFeatures } from "./feature-contributions";

function attention(why: string): StageEvidence {
  return {
    done: false,
    note: "needs attention",
    tone: "attention",
    detail: `Not done: ${why}`,
  };
}

function readLedger(mix: LinesAllocationInput, wager: bigint) {
  try {
    return buildAllocationLedger(mix, wager);
  } catch {
    return undefined;
  }
}

/** Whether the active wager's committed mix and feature target hold together. */
export function targetsEvidence(draft: StudioDraft<LinesDraft>): StageEvidence {
  const { value } = draft.revision.get();
  const { mix, wager, capWarning } = resolveActiveTargets(value);
  // The mix shown instead belongs to the base wager, so it proves nothing here.
  if (capWarning) return attention("this wager has no valid targets");
  const ledger = readLedger(mix, wager);
  const total = ledger?.contribution ?? null;
  const { over, orphan } = featureTargetProblems(
    targetFeatures(value),
    featureContributionSummary(mix, total),
    total,
  );
  if (over) return attention("the feature target is above the overall RTP");
  if (orphan) return attention("the feature target has no feature");
  if (!total || ledger?.unresolved.numerator !== 0n)
    return attention("the payout mix does not add up");
  return { done: true, detail: "Done: the payout mix adds up" };
}
