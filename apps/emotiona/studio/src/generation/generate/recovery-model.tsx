import { Button } from "@slotbench/ui/button";
import { baseWager } from "../../round-contract/composed";
import { isCategoryAudible, unlockAudio } from "../../preferences/sound-engine";
import type { LinesDraft } from "../../model/lines-draft";
import { buildAllocationLedger } from "../../model/lines-allocation";
import type { LinesAllocationInput } from "../../model/lines-allocation";
import { mixHitRate } from "../../model/live-mix";
import { multiplier, percent } from "../../model/live-mix-display";
import type { CommandRecoveryAction } from "../discovery";
import {
  dropMissingPayoutsAndRebalance,
  firstMissingTargetGroup,
  lowerMinimaToFoundCounts,
  missingPayoutsFromReport,
  quickExtendPlan,
  unfoundPayoutsAfterLargeSearch,
} from "../recovery";
import { payoutRange } from "../../runs/report";
import type { GenerationReport } from "../../runs/report";
import { presets } from "./presets";
import type { Budget, Extension } from "./presets";

export type RunRecoveryActions = {
  readonly busy: boolean;
  readonly actions: readonly CommandRecoveryAction[];
  readonly dropMissing?:
    | {
        readonly payouts: readonly bigint[];
        readonly adjustedMinimaCount: number;
        readonly keptRtp: string;
        readonly keptHits: string;
        readonly onApply: () => void;
      }
    | undefined;
};

type RecoveryAction = Pick<
  CommandRecoveryAction,
  "label" | "title" | "onClick"
> & {
  readonly railLabel?: string;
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
    | ((group: GenerationReport["groups"][number], payout?: bigint) => void)
    | undefined;
}): {
  railRecovery: RunRecoveryActions | undefined;
  commandActions: readonly CommandRecoveryAction[] | undefined;
  preferTargetRecovery: boolean;
} {
  if (!source || !report) {
    return {
      railRecovery: undefined,
      commandActions: undefined,
      preferTargetRecovery: false,
    };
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
  const minima = lowerPlan
    ? {
        label: "Match minima",
        railLabel: "Match minima & reclassify",
        title:
          "Lower unmet diversity minima to found counts and reclassify without changing probabilities or RTP",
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
  const dropLedger = dropPlan
    ? buildAllocationLedger(dropPlan.targets, wager)
    : null;
  const dropMissing =
    dropPlan && dropLedger
      ? {
          payouts: dropPlan.droppedPayouts,
          adjustedMinimaCount: dropPlan.adjustedMinimaCount,
          keptRtp: percent(dropLedger.contribution),
          keptHits: percent(mixHitRate(dropLedger)),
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

  const suspectPayouts = unfoundPayoutsAfterLargeSearch(report);
  const missingGroup =
    report.missingKeys > 0
      ? firstMissingTargetGroup(report, suspectPayouts)
      : undefined;
  const missingPayout =
    missingGroup?.buckets.find(({ payout }) => suspectPayouts.includes(payout))
      ?.payout ??
    missingGroup?.buckets.find(({ diversity }) => diversity.distinctSeeds === 0)
      ?.payout;
  const edit =
    missingGroup && onViewTarget
      ? {
          label: "Edit in Targets",
          onClick: () => onViewTarget(missingGroup, missingPayout),
        }
      : undefined;
  const drop = dropMissing
    ? {
        label:
          dropMissing.payouts.length === 1
            ? `Drop ${multiplier(dropMissing.payouts[0]!)}…`
            : `Drop ${dropMissing.payouts.length} unfound…`,
        railLabel: "Drop unfound payouts",
        title: `Review unfound payouts to zero out and rebalance to ${dropMissing.keptRtp} RTP`,
        onClick: onOpenDropConfirm,
      }
    : undefined;
  const preferTargetRecovery =
    suspectPayouts.length > 0 && Boolean(edit || drop);
  const orderedActions: readonly (RecoveryAction | undefined)[] =
    preferTargetRecovery
      ? [edit, drop, quickExtend]
      : [quickExtend, minima, drop, edit];
  const railActions = orderedActions
    .filter((action) => action !== undefined)
    .map((action, index): CommandRecoveryAction => ({
      ...action,
      label: action.railLabel ?? action.label,
      tone: index === 0 ? "soft" : "outline",
      disabled: busy,
    }));
  const commandActions = (
    preferTargetRecovery
      ? orderedActions
      : [quickExtend, minima ?? drop ?? edit]
  )
    .filter((action) => action !== undefined)
    .map((action, index): CommandRecoveryAction => ({
      ...action,
      tone: index === 0 ? "soft" : "outline",
      disabled: busy,
    }));

  return {
    railRecovery:
      railActions.length > 0
        ? { busy, actions: railActions, dropMissing }
        : undefined,
    commandActions: commandActions.length > 0 ? commandActions : undefined,
    preferTargetRecovery,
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
  const missingPayouts = missingPayoutsFromReport(report);
  if (
    report.shortfalls.length === 0 &&
    missingPayouts.length === 0 &&
    !failureMessage
  ) {
    return null;
  }
  const dropMissing = recovery?.dropMissing;
  const showConfirm = Boolean(confirmDropOpen && dropMissing);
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
                Flexible bands rebalance to keep {dropMissing.keptRtp} RTP and{" "}
                {dropMissing.keptHits} hits
                {dropMissing.adjustedMinimaCount > 0
                  ? `, and ${dropMissing.adjustedMinimaCount} remaining diversity ${dropMissing.adjustedMinimaCount === 1 ? "minimum matches" : "minima match"} found counts`
                  : ""}
                . Undoable in draft history.
              </p>
              <div className="generation-rail-recovery-actions">
                <Button
                  type="button"
                  wrap
                  disabled={recovery.busy}
                  onClick={() => {
                    onConfirmDropChange?.(false);
                    dropMissing.onApply();
                  }}
                >
                  Apply &amp; reclassify
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  wrap
                  disabled={recovery.busy}
                  onClick={() => onConfirmDropChange?.(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="generation-rail-recovery-actions">
              {recovery.actions.map((action) => (
                <Button
                  key={action.label}
                  type="button"
                  variant={action.tone === "soft" ? "quiet" : "secondary"}
                  wrap
                  title={action.title}
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
