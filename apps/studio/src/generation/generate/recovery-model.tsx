import { baseWager } from "../../round-contract/composed";
import { isCategoryAudible, unlockAudio } from "../../preferences/sound-engine";
import type { LinesDraft } from "../../model/lines-draft";
import type { LinesAllocationInput } from "../../model/lines-allocation";
import { multiplier } from "../../model/live-mix-display";
import type { CommandRecoveryAction } from "../discovery";
import {
  dropMissingPayoutsAndRebalance,
  firstMissingTargetGroup,
  lowerMinimaToFoundCounts,
  quickExtendPlan,
} from "../recovery";
import { payoutRange } from "../../runs/report";
import type { GenerationReport } from "../../runs/report";
import { presets } from "./presets";
import type { Budget, Extension } from "./presets";

export type RunRecoveryActions = {
  readonly busy: boolean;
  readonly quickExtend?:
    { readonly label: string; readonly onClick: () => void } | undefined;
  readonly lowerMinima?:
    | { readonly adjustedCount: number; readonly onClick: () => void }
    | undefined;
  readonly dropMissing?:
    | {
        readonly payouts: readonly bigint[];
        readonly adjustedMinimaCount: number;
        readonly onApply: () => void;
      }
    | undefined;
  readonly onEditMissing?: (() => void) | undefined;
};

function formatPayoutList(payouts: readonly bigint[]): string {
  const head = payouts.slice(0, 4).map((payout) => multiplier(payout));
  return payouts.length > 4
    ? `${head.join(", ")} +${payouts.length - 4} more`
    : head.join(", ");
}

export function buildRecoveryModel({
  source,
  report,
  targets,
  wager = baseWager,
  canEditDraft,
  retainedFloor,
  busy,
  payoutOnly,
  onQuickExtend,
  onOpenExtension,
  onReclassify,
  onOpenDropConfirm,
  onViewTarget,
}: {
  source: Extension | null;
  report: GenerationReport | null;
  targets: LinesDraft["targets"] | undefined;
  wager?: bigint | undefined;
  canEditDraft: boolean;
  retainedFloor: number;
  busy: boolean;
  payoutOnly: boolean;
  onQuickExtend: (source: Extension, budget: Budget) => void;
  onOpenExtension: () => void;
  onReclassify: (
    sourceId: string,
    report: GenerationReport,
    nextTargets: LinesAllocationInput,
    editLabel: string,
  ) => void;
  onOpenDropConfirm: () => void;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
}): {
  railRecovery: RunRecoveryActions | undefined;
  commandActions: readonly CommandRecoveryAction[] | undefined;
} {
  if (!source || !report) {
    return { railRecovery: undefined, commandActions: undefined };
  }

  const quickPlan = quickExtendPlan(
    source,
    retainedFloor,
    presets.Standard.seconds,
  );
  const quickExtend = quickPlan
    ? {
        label: quickPlan.label,
        onClick: () => {
          if (payoutOnly) {
            onOpenExtension();
            return;
          }
          if (isCategoryAudible("generation")) unlockAudio();
          onQuickExtend(source, quickPlan.budget);
        },
      }
    : undefined;

  const lowerPlan =
    canEditDraft &&
    targets &&
    !payoutOnly &&
    report.missingKeys === 0 &&
    report.shortfalls.length > 0
      ? lowerMinimaToFoundCounts(targets, report, wager)
      : null;
  const lowerMinima = lowerPlan
    ? {
        adjustedCount: lowerPlan.adjustedCount,
        onClick: () => {
          if (isCategoryAudible("generation")) unlockAudio();
          onReclassify(
            source.id,
            report,
            lowerPlan.targets,
            "Match diversity minima to found pool",
          );
        },
      }
    : undefined;

  const dropPlan =
    canEditDraft && targets && !payoutOnly && report.missingKeys > 0
      ? dropMissingPayoutsAndRebalance(targets, report, wager)
      : null;
  const dropMissing = dropPlan
    ? {
        payouts: dropPlan.droppedPayouts,
        adjustedMinimaCount: dropPlan.adjustedMinimaCount,
        onApply: () => {
          if (isCategoryAudible("generation")) unlockAudio();
          onReclassify(
            source.id,
            report,
            dropPlan.targets,
            "Drop unfound payouts to match pool",
          );
        },
      }
    : undefined;

  const missingGroup =
    report.missingKeys > 0 ? firstMissingTargetGroup(report) : undefined;
  const onEditMissing =
    missingGroup && onViewTarget ? () => onViewTarget(missingGroup) : undefined;

  const hasRailAction = Boolean(
    quickExtend || lowerMinima || dropMissing || onEditMissing,
  );
  const railRecovery: RunRecoveryActions | undefined = hasRailAction
    ? {
        busy,
        quickExtend,
        lowerMinima,
        dropMissing,
        onEditMissing,
      }
    : undefined;

  const commandActions: CommandRecoveryAction[] = [];
  if (quickExtend) {
    commandActions.push({
      label: quickExtend.label,
      tone: "soft",
      disabled: busy,
      onClick: quickExtend.onClick,
    });
  }
  const secondaryTone: "soft" | "outline" = quickExtend ? "outline" : "soft";
  if (lowerMinima) {
    commandActions.push({
      label: "Match minima",
      tone: secondaryTone,
      title:
        "Lower unmet diversity minima to found counts and reclassify without changing probabilities or RTP",
      disabled: busy,
      onClick: lowerMinima.onClick,
    });
  } else if (dropMissing) {
    commandActions.push({
      label:
        dropMissing.payouts.length === 1
          ? `Drop ${multiplier(dropMissing.payouts[0]!)}…`
          : `Drop ${dropMissing.payouts.length} unfound…`,
      tone: secondaryTone,
      title: "Review unfound payouts to zero out and rebalance to 96% RTP",
      disabled: busy,
      onClick: onOpenDropConfirm,
    });
  } else if (onEditMissing) {
    commandActions.push({
      label: "Edit in Targets",
      tone: secondaryTone,
      disabled: busy,
      onClick: onEditMissing,
    });
  }

  return {
    railRecovery,
    commandActions: commandActions.length > 0 ? commandActions : undefined,
  };
}

export function RunShortfallBreakdown({
  report,
  failureMessage,
  recovery,
  confirmDropOpen = false,
  onConfirmDropChange,
}: {
  report: GenerationReport;
  failureMessage?: string | null | undefined;
  recovery?: RunRecoveryActions | undefined;
  confirmDropOpen?: boolean | undefined;
  onConfirmDropChange?: ((open: boolean) => void) | undefined;
}) {
  const missingPayouts = report.groups.flatMap((group) =>
    group.buckets
      .filter((item) => item.diversity.distinctSeeds === 0)
      .map((item) => item.payout),
  );
  if (
    report.shortfalls.length === 0 &&
    missingPayouts.length === 0 &&
    !failureMessage
  ) {
    return null;
  }
  const dropMissing = recovery?.dropMissing;
  const showConfirm = Boolean(confirmDropOpen && dropMissing);
  const escapeTone = recovery?.quickExtend
    ? "studio-preview-outline"
    : "studio-preview-soft";
  return (
    <div
      className="generation-rail-gap"
      role="region"
      aria-label="Search shortfall"
    >
      {report.shortfalls
        .slice(0, 4)
        .map(({ scope, lower, upper, required, actual }) => {
          const pct =
            required.distinctSeeds > 0
              ? Math.min(
                  100,
                  Math.round(
                    (actual.distinctSeeds / required.distinctSeeds) * 100,
                  ),
                )
              : 0;
          return (
            <div
              key={`${scope}-${lower}-${upper}`}
              className="generation-rail-gap-item"
            >
              <div className="generation-rail-gap-head">
                <b className="generation-gold">
                  {payoutRange(lower, upper)} shortfall
                </b>
                <b className="generation-gold">
                  {actual.distinctSeeds.toLocaleString()} /{" "}
                  {required.distinctSeeds.toLocaleString()} seeds
                </b>
              </div>
              <div className="generation-mini" aria-hidden="true">
                <i
                  style={{
                    width: `${pct}%`,
                    background: "var(--color-danger)",
                  }}
                />
              </div>
            </div>
          );
        })}
      {missingPayouts.length > 0 && (
        <small className="generation-rail-gap-note">
          Missing payouts:{" "}
          {missingPayouts
            .slice(0, 6)
            .map((payout) => multiplier(payout))
            .join(", ")}
          {missingPayouts.length > 6
            ? ` +${missingPayouts.length - 6} more`
            : ""}
        </small>
      )}
      <small className="generation-rail-gap-note">
        {failureMessage ??
          "Raise seed budget from checkpoint to finish rare bucket diversity."}
      </small>
      {recovery && (
        <div className="generation-rail-recovery">
          {showConfirm && dropMissing ? (
            <div
              className="generation-rail-confirm"
              role="region"
              aria-label="Confirm target update"
            >
              <p className="generation-rail-confirm-title">
                Zero out {formatPayoutList(dropMissing.payouts)} and reclassify?
              </p>
              <p className="generation-rail-confirm-copy">
                Flexible bands rebalance to keep 96% RTP and 35% hits
                {dropMissing.adjustedMinimaCount > 0
                  ? `, and ${dropMissing.adjustedMinimaCount} remaining diversity ${dropMissing.adjustedMinimaCount === 1 ? "minimum matches" : "minima match"} found counts`
                  : ""}
                . Undoable in draft history.
              </p>
              <div className="generation-rail-recovery-actions">
                <button
                  type="button"
                  className="studio-preview-soft"
                  disabled={recovery.busy}
                  onClick={() => {
                    onConfirmDropChange?.(false);
                    dropMissing.onApply();
                  }}
                >
                  Apply &amp; reclassify
                </button>
                <button
                  type="button"
                  className="studio-preview-outline"
                  disabled={recovery.busy}
                  onClick={() => onConfirmDropChange?.(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="generation-rail-recovery-actions">
              {recovery.quickExtend && (
                <button
                  type="button"
                  className="studio-preview-soft"
                  disabled={recovery.busy}
                  onClick={recovery.quickExtend.onClick}
                >
                  {recovery.quickExtend.label}
                </button>
              )}
              {recovery.lowerMinima && (
                <button
                  type="button"
                  className={escapeTone}
                  title="Lower unmet diversity minima to found counts and reclassify without changing probabilities or RTP"
                  disabled={recovery.busy}
                  onClick={recovery.lowerMinima.onClick}
                >
                  Match minima &amp; reclassify
                </button>
              )}
              {dropMissing && (
                <button
                  type="button"
                  className={escapeTone}
                  disabled={recovery.busy}
                  onClick={() => onConfirmDropChange?.(true)}
                >
                  Drop unfound payouts
                </button>
              )}
              {recovery.onEditMissing && (
                <button
                  type="button"
                  className="studio-preview-outline"
                  disabled={recovery.busy}
                  onClick={recovery.onEditMissing}
                >
                  Edit in Targets
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
