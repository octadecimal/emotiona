import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { baseWager } from "../round-contract/composed";
import { resolveLines } from "../round-contract/resolution";
import { isCategoryAudible, unlockAudio } from "../preferences/sound-engine";
import { useStudioSelector } from "../studio-preview/draft";
import { useStudioSavedGameId } from "../studio-preview/host";
import {
  StageInspector,
  useStageInspector,
} from "../studio-preview/inspector-slot";
import { linesAuthoringJson } from "../studio-preview/lines-draft";
import type { LinesDraft } from "../studio-preview/lines-draft";
import { orchardFreeSpinsTourSeedPrefix } from "../studio-preview/orchard-free-spins";
import type { EditorProps } from "../studio-preview/registry";
import { formatWagerMultiple } from "../studio-preview/wager-modes";
import {
  resolveActiveTargets,
  withActiveTargets,
} from "../targets/active-targets";
import { feasibilityPlan } from "../targets/feasibility-client";
import { buildAllocationLedger } from "../targets/lines-allocation";
import type { LinesAllocationInput } from "../targets/lines-allocation";
import { multiplier, targetSelection } from "../targets/live-mix-display";
import {
  registerTourEphemeralJob,
  unregisterTourEphemeralJob,
} from "../tour-v1/ephemeral-jobs";
import { emitTourEvent, useTourHost } from "../tour-v1/signals";
import {
  changeGenerationJob,
  extendGenerationJob,
  GenerationEvidenceError,
  generationMessage,
  GenerationRequestError,
  legacyMaxSeedBudget,
  maxRetainedSeeds,
  maxSeedBudget,
  missingGeneration,
  newGenerationId,
  readGenerationJob,
  reclassifyGenerationJob,
  requireGenerationOwner,
  submitGeneration,
} from "./client";
import type { GenerationJob, GenerationSettings } from "./client";
import {
  BucketInspectorContent,
  buildPlaceholderGroups,
  CommandStrip,
  Discovery,
  PoolSummary,
  Shortfalls,
  shortfallCount,
  vesselShade,
} from "./discovery";
import type {
  CommandRecoveryAction,
  CommandStripProps,
  DiscoveryInspectorContext,
} from "./discovery";
import { isWorking, useLiveGeneration } from "./live-run";
import {
  readLiveGeneration,
  renewGenerationDeadline,
  writeLiveGeneration,
} from "./live-state";
import type { LiveGeneration } from "./live-state";
import {
  canExtendSource,
  defaultExtensionBudget,
  describeGenerationFailure,
  dropMissingPayoutsAndRebalance,
  firstMissingTargetGroup,
  inferredReportFailure,
  legacyMaxRetainedSeeds,
  lowerMinimaToFoundCounts,
  quickExtendPlan,
} from "./recovery";
import type { BudgetLimits, ExtensionSource } from "./recovery";
import { payoutRange } from "./report";
import type { GenerationReport } from "./report";
import { useGenerationSelection, verifyGenerationSelection } from "./selection";
import type { SavedGenerationRun } from "./selection";
import { PoolImpactContent, WeightInspector } from "./weight-inspector";
import type {
  WeightInspectorSnapshot,
  WeightInspectorTarget,
} from "./weight-inspector";
import "./generation.css";

const presets = {
  Preview: {
    seedBudget: 512,
    maxRetained: 512,
    seconds: 15,
    shortSeeds: "512",
  },
  Standard: {
    seedBudget: 10_000,
    maxRetained: 2048,
    seconds: 60,
    shortSeeds: "10k",
  },
  Thorough: {
    seedBudget: 100_000,
    maxRetained: 10_000,
    seconds: 180,
    shortSeeds: "100k",
  },
  Exhaustive: {
    seedBudget: 500_000,
    maxRetained: 10_000,
    seconds: 600,
    shortSeeds: "500k",
  },
} as const;

type PresetName = keyof typeof presets;
type Budget = BudgetLimits;
type Preset = PresetName | "Custom";
type RailMode = "bucket" | "run" | "weights";
type Extension = ExtensionSource;

type RunRecoveryActions = {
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

const presetOrder: readonly PresetName[] = [
  "Preview",
  "Standard",
  "Thorough",
  "Exhaustive",
];
const percentFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 4,
});

export function retainedOutcomesFloor(
  targets: LinesDraft["targets"],
  wager: bigint = baseWager,
): number {
  const ledger = buildAllocationLedger(targets, wager);
  const zeroFloor =
    ledger.zero.probability.numerator > 0n
      ? Math.max(1, ledger.zero.minima.distinctSeeds ?? 0)
      : 0;
  const rangesFloor = ledger.ranges.reduce((total, range) => {
    const exactFloor = range.exacts.reduce(
      (sum, exact) =>
        exact.probability.numerator > 0n
          ? sum + Math.max(1, exact.minima.distinctSeeds ?? 0)
          : sum,
      0,
    );
    return total + Math.max(exactFloor, range.minima.distinctSeeds ?? 0);
  }, 0);
  return zeroFloor + rangesFloor;
}

function useIsTabletViewport(): boolean {
  const [tablet, setTablet] = useState(
    () =>
      window.matchMedia("(min-width: 641px) and (max-width: 1099px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia(
      "(min-width: 641px) and (max-width: 1099px)",
    );
    const update = () => setTablet(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return tablet;
}

function useIsPhoneViewport(): boolean {
  const [phone, setPhone] = useState(
    () => window.matchMedia("(max-width: 640px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setPhone(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

function RailSegmentedSwitcher({
  railMode,
  hasGap,
  onSelectMode,
}: {
  railMode: RailMode;
  hasGap: boolean;
  onSelectMode: (mode: RailMode) => void;
}) {
  return (
    <div
      className="generation-rail-seg"
      role="group"
      aria-label="Inspector views"
    >
      <button
        type="button"
        className={railMode === "bucket" ? "is-on" : undefined}
        aria-pressed={railMode === "bucket"}
        onClick={() => onSelectMode("bucket")}
      >
        Bucket
      </button>
      <button
        type="button"
        className={railMode === "run" ? "is-on" : undefined}
        aria-pressed={railMode === "run"}
        data-tour="generate-run-tab"
        onClick={() => onSelectMode("run")}
      >
        Run
        {hasGap && <span className="generation-r-dot" aria-hidden="true" />}
      </button>
      <button
        type="button"
        className={railMode === "weights" ? "is-on" : undefined}
        aria-pressed={railMode === "weights"}
        aria-expanded={railMode === "weights"}
        data-tour="generate-weights-toggle"
        onClick={() => onSelectMode("weights")}
      >
        Weights
      </button>
    </div>
  );
}

function formatPayoutList(payouts: readonly bigint[]): string {
  const head = payouts.slice(0, 4).map((payout) => multiplier(payout));
  return payouts.length > 4
    ? `${head.join(", ")} +${payouts.length - 4} more`
    : head.join(", ");
}

function buildRecoveryModel({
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

function RunShortfallBreakdown({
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
                <i style={{ width: `${pct}%`, background: "#ff869f" }} />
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

interface BudgetDraftState {
  readonly customMode: boolean;
  readonly customBudget: Budget;
  readonly approvedRevision: number | undefined;
  readonly setCustomMode: (next: boolean) => void;
  readonly setCustomBudget: (next: Budget) => void;
  readonly setApprovedRevision: (next: number | undefined) => void;
}

function RailBudgetForm({
  source,
  busy,
  selectedPreset,
  onSelectPreset,
  budgetDraft,
  start,
  extend,
  clear,
  roundTargetsRevision,
  retainedFloor = 0,
}: {
  source?: Extension | undefined;
  busy: boolean;
  selectedPreset: PresetName;
  onSelectPreset: (preset: PresetName) => void;
  budgetDraft?: BudgetDraftState | undefined;
  start: (budget: Budget, approvedRevision?: number) => void;
  extend: (
    source: Extension,
    budget: Budget,
    approvedRevision?: number,
  ) => void;
  clear?: (() => void) | undefined;
  roundTargetsRevision?: number | undefined;
  retainedFloor?: number;
}) {
  const [localApprovedRevision, setLocalApprovedRevision] = useState<number>();
  const approvedRevision =
    !source && budgetDraft
      ? budgetDraft.approvedRevision
      : localApprovedRevision;
  const setApprovedRevision =
    !source && budgetDraft
      ? budgetDraft.setApprovedRevision
      : setLocalApprovedRevision;
  const payoutOnly = roundTargetsRevision !== undefined;
  const payoutOnlyApproved =
    payoutOnly && approvedRevision === roundTargetsRevision;
  const [localCustomMode, setLocalCustomMode] = useState<boolean>(
    Boolean(source),
  );
  const customMode =
    !source && budgetDraft ? budgetDraft.customMode : localCustomMode;
  const setCustomMode =
    !source && budgetDraft ? budgetDraft.setCustomMode : setLocalCustomMode;
  const preset: Preset = source || customMode ? "Custom" : selectedPreset;
  const isLegacy = source?.retentionPolicy === "global-limit";
  const seedCeiling = isLegacy ? legacyMaxSeedBudget : maxSeedBudget;
  const retainedCeiling = isLegacy ? legacyMaxRetainedSeeds : maxRetainedSeeds;
  const retainedOnly = source?.failure === "retained_outcomes";
  const [localCustom, setLocalCustom] = useState<Budget>(() => {
    if (!source) {
      const p = presets[selectedPreset];
      return {
        seedBudget: p.seedBudget,
        maxRetained: p.maxRetained,
        seconds: p.seconds,
      };
    }
    return defaultExtensionBudget(source, presets.Standard.seconds);
  });
  const custom =
    !source && budgetDraft ? budgetDraft.customBudget : localCustom;
  const setCustom =
    !source && budgetDraft ? budgetDraft.setCustomBudget : setLocalCustom;

  const budget: Budget =
    preset === "Custom"
      ? custom
      : {
          seedBudget: presets[preset].seedBudget,
          maxRetained: presets[preset].maxRetained,
          seconds: presets[preset].seconds,
        };
  const seedMinimum = source?.seedCount ?? 1;
  const retainedMinimum = source?.maxRetained ?? 1;
  const floorBlocked = !isLegacy && retainedFloor > budget.maxRetained;
  const canSubmit =
    !floorBlocked &&
    budget.seedBudget >= seedMinimum &&
    budget.seedBudget <= seedCeiling &&
    budget.maxRetained >= retainedMinimum &&
    budget.maxRetained <= Math.min(retainedCeiling, budget.seedBudget) &&
    budget.seconds >= 1 &&
    budget.seconds <= 900 &&
    (!source ||
      (retainedOnly
        ? budget.maxRetained > retainedMinimum
        : budget.seedBudget > seedMinimum ||
          budget.maxRetained > retainedMinimum));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || (payoutOnly && !payoutOnlyApproved)) return;
    if (isCategoryAudible("generation")) unlockAudio();
    if (source) extend(source, budget, approvedRevision);
    else start(budget, approvedRevision);
  }

  return (
    <form
      id="generation-budget-form"
      className="generation-rail-form"
      data-tour={source ? undefined : "generate-budget"}
      onSubmit={submit}
    >
      {source ? (
        <div className="generation-rail-ext-head">
          <h4>Extend search budget</h4>
          <small>
            {retainedOnly
              ? "This checkpoint saturated all positive payout buckets before meeting diversity minima. Raise the retained seed limit to continue."
              : "Increase a limit to continue discovery using this checkpoint’s frozen payout plan."}
          </small>
        </div>
      ) : (
        <div
          className="generation-preset-grid"
          role="group"
          aria-label="Budget preset"
        >
          {presetOrder.map((option) => {
            const p = presets[option];
            const active = preset === option;
            return (
              <button
                key={option}
                type="button"
                className={`generation-p-card${active ? " is-on" : ""}`}
                aria-pressed={active}
                aria-label={option}
                onClick={() => {
                  setCustomMode(false);
                  onSelectPreset(option);
                }}
              >
                <b>{option}</b>
                <small aria-hidden="true">
                  {p.seedBudget.toLocaleString()} ·{" "}
                  {p.maxRetained.toLocaleString()} cap
                </small>
              </button>
            );
          })}
        </div>
      )}

      <div className="generation-limits-3">
        <label>
          <span aria-hidden="true">Seeds</span>
          <input
            type="number"
            aria-label="Seed limit"
            value={budget.seedBudget || ""}
            readOnly={preset !== "Custom"}
            min={seedMinimum}
            max={seedCeiling}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                seedBudget: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          <span aria-hidden="true">Retained</span>
          <input
            type="number"
            aria-label="Retained seed limit"
            value={budget.maxRetained || ""}
            readOnly={preset !== "Custom"}
            min={retainedMinimum}
            max={Math.min(
              retainedCeiling,
              budget.seedBudget || retainedCeiling,
            )}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                maxRetained: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          <span aria-hidden="true">Timeout</span>
          <input
            type="number"
            aria-label="Pause after (seconds)"
            value={budget.seconds || ""}
            readOnly={preset !== "Custom"}
            min={1}
            max={900}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                seconds: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
      </div>

      {payoutOnly && (
        <label className="generation-payout-only-check">
          <input
            type="checkbox"
            checked={payoutOnlyApproved}
            onChange={({ currentTarget }) =>
              setApprovedRevision(
                currentTarget.checked ? roundTargetsRevision : undefined,
              )
            }
          />{" "}
          {source
            ? "Extend the frozen payout search only"
            : "Search payout targets only"}
        </label>
      )}

      {floorBlocked && (
        <p role="alert" className="generation-rail-alert">
          These diversity minima need at least {retainedFloor.toLocaleString()}{" "}
          retained outcomes. Raise retained outcomes or lower the minima.
        </p>
      )}

      <div className="generation-rail-submit-row">
        {!source && (
          <button
            type="button"
            className="studio-preview-outline"
            aria-pressed={customMode}
            onClick={() => {
              if (!customMode) {
                setCustom(budget);
                setCustomMode(true);
              } else {
                setCustomMode(false);
              }
            }}
          >
            {customMode ? "Preset" : "Custom"}
          </button>
        )}
        <button
          type="submit"
          className="studio-preview-primary generation-rail-submit"
          data-tour={source ? undefined : "generate-start"}
          disabled={!canSubmit || busy || (payoutOnly && !payoutOnlyApproved)}
        >
          {source
            ? payoutOnly
              ? "Extend payout-only search"
              : "Extend search"
            : payoutOnly
              ? "Start payout-only search"
              : "Start search"}
          <span aria-hidden="true"> ▶</span>
        </button>
        {clear && (
          <button
            type="button"
            className="studio-preview-outline"
            onClick={clear}
          >
            Close extension
          </button>
        )}
      </div>
    </form>
  );
}

function RailSavedResults({
  refinedId,
  onSelected,
}: {
  refinedId?: string | undefined;
  onSelected?: (() => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function select(run: SavedGenerationRun) {
    if (!selection) return;
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setIssue("");
    setPending(run.id);
    try {
      const report = await verifyGenerationSelection(
        run,
        selection.owner,
        next.signal,
      );
      if (next.signal.aborted) return;
      selection.select(run, report);
      onSelected?.();
      emitTourEvent({ type: "generate:saved-select", runId: run.id });
    } catch (error) {
      if (!next.signal.aborted)
        setIssue(
          missingGeneration(error)
            ? "This saved result has expired or is unavailable."
            : generationMessage(error),
        );
    } finally {
      if (!next.signal.aborted) setPending(null);
    }
  }

  const active = selection?.current;
  return (
    <section
      className="generation-rail-saved"
      data-tour="generate-saved-results"
      aria-label="Saved results"
    >
      <div className="generation-b-head">
        <h3>Saved results</h3>
        <small>24h retention</small>
      </div>
      {selection?.saved.length ? (
        <ul className="generation-saved generation-saved-chips">
          {selection.saved.map((run) => (
            <li key={run.id}>
              <button
                type="button"
                className={run.id === active?.id ? "is-on" : undefined}
                aria-pressed={run.id === active?.id}
                disabled={pending === run.id}
                onClick={() => void select(run)}
              >
                {pending === run.id ? "Opening" : "Result"} {run.id.slice(0, 8)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="generation-rail-empty">
          Completed and short searches with results appear here for 24 hours.
        </p>
      )}
      {refinedId && active?.id === refinedId && (
        <p role="status" className="generation-rail-note">
          Saved a new result. Verify it before export.
        </p>
      )}
      {issue && (
        <p role="alert" className="generation-rail-alert">
          {issue}
        </p>
      )}
    </section>
  );
}

function RunConsoleContent({
  isIdle,
  activeReport,
  hasGap,
  failureMessage,
  recovery,
  confirmDropOpen,
  onConfirmDropChange,
  extensionSource,
  onCloseExtension,
  busy,
  selectedPreset,
  onSelectPreset,
  budgetDraft,
  start,
  extend,
  roundTargetsRevision,
  retainedFloor,
  showSavedResults,
  refinedId,
  onAnalyze,
  onPlaytest,
}: {
  isIdle: boolean;
  activeReport: GenerationReport | null;
  hasGap: boolean;
  failureMessage?: string | null | undefined;
  recovery?: RunRecoveryActions | undefined;
  confirmDropOpen?: boolean | undefined;
  onConfirmDropChange?: ((open: boolean) => void) | undefined;
  extensionSource?: Extension | undefined;
  onCloseExtension?: (() => void) | undefined;
  busy: boolean;
  selectedPreset: PresetName;
  onSelectPreset: (preset: PresetName) => void;
  budgetDraft?: BudgetDraftState | undefined;
  start: (budget: Budget, approvedRevision?: number) => void;
  extend: (
    source: Extension,
    budget: Budget,
    approvedRevision?: number,
  ) => void;
  roundTargetsRevision?: number | undefined;
  retainedFloor: number;
  showSavedResults: boolean;
  refinedId?: string | undefined;
  onAnalyze?: (() => void) | undefined;
  onPlaytest?: (() => void) | undefined;
}) {
  const totalBuckets = activeReport
    ? activeReport.groups.reduce((sum, group) => sum + group.buckets.length, 0)
    : 0;
  const saturatedBuckets = activeReport
    ? activeReport.groups.reduce((sum, group) => sum + group.saturatedCount, 0)
    : 0;
  const hasPoolDetails = Boolean(
    activeReport &&
    (activeReport.maximumReturn ||
      activeReport.unclassifiedAttempts > 0 ||
      activeReport.shortfalls.length > 0),
  );

  return (
    <div className="generation-rail-body">
      {activeReport && hasGap && (
        <RunShortfallBreakdown
          report={activeReport}
          failureMessage={failureMessage}
          recovery={recovery}
          confirmDropOpen={confirmDropOpen}
          onConfirmDropChange={onConfirmDropChange}
        />
      )}

      <RailBudgetForm
        key={extensionSource ? `ext-${extensionSource.id}` : "new-search"}
        source={extensionSource}
        busy={busy}
        selectedPreset={selectedPreset}
        onSelectPreset={onSelectPreset}
        budgetDraft={budgetDraft}
        start={start}
        extend={extend}
        clear={onCloseExtension}
        roundTargetsRevision={roundTargetsRevision}
        retainedFloor={retainedFloor}
      />

      <div className="generation-r-rows">
        <div className="generation-r-row">
          <span>Assigned RTP</span>
          <b>
            {activeReport
              ? `${percentFormat.format(activeReport.assignedRtp)}%`
              : "—"}
          </b>
        </div>
        <div className="generation-r-row">
          <span>Missing payouts</span>
          <b
            className={
              activeReport
                ? activeReport.missingKeys > 0
                  ? "generation-gold"
                  : "generation-green"
                : undefined
            }
          >
            {activeReport ? activeReport.missingKeys.toLocaleString() : "0"}
          </b>
        </div>
        {activeReport ? (
          <>
            <div className="generation-r-row">
              <span>Retained / limit</span>
              <b>
                {activeReport.retained.toLocaleString()} /{" "}
                {activeReport.maxRetained.toLocaleString()}
              </b>
            </div>
            {activeReport.retentionPolicy === "per-bucket" && (
              <div className="generation-r-row">
                <span>Saturated buckets</span>
                <b>
                  {saturatedBuckets.toLocaleString()} /{" "}
                  {totalBuckets.toLocaleString()}
                </b>
              </div>
            )}
          </>
        ) : (
          <div className="generation-r-row">
            <span>Diversity floor</span>
            <b>{(retainedFloor ?? 0).toLocaleString()} retained min</b>
          </div>
        )}
      </div>

      {activeReport && hasPoolDetails && (
        <details className="generation-rail-details">
          <summary>
            {activeReport.maximumReturn
              ? "Maximum return & pool details"
              : "Pool details"}
          </summary>
          <div className="generation-rail-details-body">
            <PoolSummary report={activeReport} />
            <Shortfalls items={activeReport.shortfalls} />
          </div>
        </details>
      )}

      {showSavedResults && <RailSavedResults refinedId={refinedId} />}

      {!isIdle && activeReport && !hasGap && onAnalyze && (
        <button
          type="button"
          className="studio-preview-soft studio-preview-full"
          onClick={onAnalyze}
        >
          Analyze selected result<span aria-hidden="true"> →</span>
        </button>
      )}
      {!isIdle && activeReport && onPlaytest && (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onPlaytest}
        >
          ▶ Playtest run
        </button>
      )}
    </div>
  );
}

function PhoneLaunchStrip({
  selectedPreset,
  onSelectPreset,
  disabled,
  payoutOnly,
  onLaunch,
}: {
  selectedPreset: PresetName;
  onSelectPreset: (preset: PresetName) => void;
  disabled: boolean;
  payoutOnly: boolean;
  onLaunch: () => void;
}) {
  const chosen = presets[selectedPreset];
  return (
    <div className="generation-phone-launch" aria-label="Quick launch">
      <div
        className="generation-p-pills"
        role="group"
        aria-label="Phone budget preset"
      >
        {presetOrder.map((option) => {
          const p = presets[option];
          const active = selectedPreset === option;
          return (
            <button
              key={option}
              type="button"
              className={active ? "is-on" : undefined}
              aria-pressed={active}
              onClick={() => onSelectPreset(option)}
            >
              <span>{option === "Exhaustive" ? "Max" : option}</span>
              <small>{p.shortSeeds}</small>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="studio-preview-primary generation-phone-start"
        disabled={disabled}
        onClick={onLaunch}
      >
        {payoutOnly ? (
          "Review payout-only launch"
        ) : (
          <>
            <span aria-hidden="true">▶ </span>Start search
            <span aria-hidden="true">
              {" "}
              ({chosen.seedBudget.toLocaleString()} seeds)
            </span>
          </>
        )}
      </button>
    </div>
  );
}

const stateLabels: Record<GenerationJob["state"], string> = {
  queued: "Queued",
  running: "Discovering outcomes",
  paused: "Job paused",
  cancelled: "Search ended",
  failed: "Budget reached",
  succeeded: "Search complete",
};

function summarizeStatus(report: GenerationReport, job?: GenerationJob | null) {
  const hasGap =
    report.missingKeys > 0 ||
    report.shortfalls.length > 0 ||
    Boolean(job?.state === "failed" && job.failure !== null);
  const label =
    job && isWorking(job)
      ? "Discovering outcomes"
      : job?.state === "paused"
        ? "Job paused"
        : report.saturated && hasGap
          ? "All buckets saturated"
          : hasGap
            ? "Budget reached"
            : "Quotas filled";

  return { hasGap, label };
}

function LiveJob({
  live,
  owner,
  autoPlay,
  placeholderGroups,
  selectedPreset,
  onSelectPreset,
  budgetDraft,
  forget,
  start,
  extend,
  reclassify,
  targets,
  wager,
  wagerBadge,
  canEditDraft,
  busy,
  roundTargetsRevision,
  retainedFloor,
  railMode,
  onSelectRailMode,
  weightTarget,
  weightSnapshot,
  onOpenWeightPayout,
  onInspectChange,
  onSavedWeights,
  refinedId,
  isTablet,
  onViewTarget,
  onAnalyze,
  onPlaytest,
}: {
  live: LiveGeneration;
  owner: string;
  autoPlay: boolean;
  placeholderGroups: GenerationReport["groups"];
  selectedPreset: PresetName;
  onSelectPreset: (preset: PresetName) => void;
  budgetDraft: BudgetDraftState;
  forget: () => void;
  start: (budget: Budget, approvedRevision?: number) => void;
  extend: (
    source: Extension,
    budget: Budget,
    approvedRevision?: number,
  ) => void;
  reclassify: (
    sourceId: string,
    report: GenerationReport,
    nextTargets: LinesAllocationInput,
    editLabel: string,
  ) => void;
  targets: LinesDraft["targets"] | undefined;
  wager: bigint;
  wagerBadge?: string | undefined;
  canEditDraft: boolean;
  busy: boolean;
  roundTargetsRevision?: number | undefined;
  retainedFloor: number;
  railMode: RailMode;
  onSelectRailMode: (mode: RailMode) => void;
  weightTarget: WeightInspectorTarget | undefined;
  weightSnapshot: WeightInspectorSnapshot | null;
  onOpenWeightPayout: (groupId: string, payout: bigint) => void;
  onInspectChange: (snapshot: WeightInspectorSnapshot | null) => void;
  onSavedWeights: (run: SavedGenerationRun, report: GenerationReport) => void;
  refinedId?: string | undefined;
  isTablet: boolean;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  onAnalyze?: (() => void) | undefined;
  onPlaytest?: (() => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const { active: stageActive, openInspector } = useStageInspector();
  const run = useLiveGeneration(live, owner, (ref) => {
    selection?.remember(ref);
    unregisterTourEphemeralJob(ref.id);
    emitTourEvent({ type: "generate:completed", runId: ref.id });
  });
  const [extension, setExtension] = useState(false);
  const [confirmDrop, setConfirmDrop] = useState(false);
  const { job, frames, saved } = run;
  const last = frames.at(-1);
  const before = frames.at(-2);
  const observedRate =
    last &&
    before &&
    last.segment === before.segment &&
    last.segment === run.segment
      ? Math.round(
          ((last.report.searched - before.report.searched) * 1000) /
            (last.time - before.time),
        )
      : null;
  const workerRate = job?.roundsPerSecond ?? observedRate;
  const terminal =
    job &&
    job.expiresAt !== null &&
    run.settled &&
    run.connection === "connected";
  useEffect(() => {
    if (terminal) {
      unregisterTourEphemeralJob(live.id);
    }
  }, [live.id, terminal]);
  const canReconnect =
    run.connection === "wrong-owner" ||
    run.connection === "stopped" ||
    run.connection === "unavailable";
  const endedWithoutResult = Boolean((terminal || canReconnect) && !saved);
  // The ref outlives <Activity> hiding, which would otherwise replay the event.
  const failureReported = useRef(false);
  useEffect(() => {
    if (endedWithoutResult && !failureReported.current) {
      emitTourEvent({ type: "generate:failed", jobId: live.id });
    }
    failureReported.current = endedWithoutResult;
  }, [endedWithoutResult, live.id]);
  const liveSource: Extension | null =
    terminal && job && last
      ? {
          id: job.id,
          seedCount: job.seedCount,
          maxRetained: last.report.maxRetained,
          failure: job.failure,
          retentionPolicy: last.report.retentionPolicy,
        }
      : null;
  const canExtend = Boolean(liveSource && canExtendSource(liveSource));
  const failureMessage = describeGenerationFailure(
    job?.failure,
    last?.report ?? null,
  );
  const working = Boolean(job && isWorking(job));
  const showDiscovery = run.ownerVerified && (frames.length > 0 || working);
  const liveMaxRetained = budgetDraft.customMode
    ? budgetDraft.customBudget.maxRetained
    : presets[selectedPreset].maxRetained;
  const activeReport =
    (run.ownerVerified ? last?.report : undefined) ?? selection?.report ?? null;
  const fallbackGroup = activeReport?.groups[0] ?? placeholderGroups[0];
  const canInspectWeights = Boolean(selection?.current && selection.report);
  const statusInfo = activeReport
    ? summarizeStatus(activeReport, job)
    : { hasGap: false, label: job ? stateLabels[job.state] : "Connecting" };

  const statusBase = canReconnect
    ? "Updates stopped"
    : !job
      ? "Connecting to job"
      : stateLabels[job.state];
  const statusText = [
    statusBase,
    run.connection === "reconnecting" ? "Reconnecting" : null,
    run.pressure ? "Waiting for a worker slot to read progress" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const beaconState: CommandStripProps["beaconState"] = canReconnect
    ? "warn"
    : working
      ? "live"
      : job?.state === "failed" || statusInfo.hasGap
        ? "warn"
        : job?.state === "succeeded"
          ? "done"
          : "idle";

  const gapCount =
    !working && activeReport && statusInfo.hasGap
      ? Math.max(
          activeReport.shortfalls.length + activeReport.missingKeys,
          shortfallCount(activeReport) > 0 ? 1 : 0,
        )
      : 0;

  const openRunRail = useCallback(
    (withExtension = false) => {
      if (withExtension) setExtension(true);
      onSelectRailMode("run");
      openInspector();
    },
    [onSelectRailMode, openInspector],
  );

  const openDropConfirm = useCallback(() => {
    setConfirmDrop(true);
    onSelectRailMode("run");
    openInspector();
  }, [onSelectRailMode, openInspector]);

  const recovery = buildRecoveryModel({
    source:
      run.ownerVerified && !working && statusInfo.hasGap ? liveSource : null,
    report:
      run.ownerVerified && !working && statusInfo.hasGap
        ? (last?.report ?? null)
        : null,
    targets,
    wager,
    canEditDraft,
    retainedFloor,
    busy: busy || run.busy,
    payoutOnly: roundTargetsRevision !== undefined,
    onQuickExtend: (source, budget) => extend(source, budget),
    onOpenExtension: () => openRunRail(true),
    onReclassify: reclassify,
    onOpenDropConfirm: openDropConfirm,
    onViewTarget,
  });

  const commandBar: Omit<CommandStripProps, "vcr" | "progressPct"> = {
    statusText,
    beaconState,
    cursor:
      job && run.ownerVerified
        ? { searched: job.cursor, budget: job.seedCount }
        : null,
    jobIdShort: job && run.ownerVerified ? job.id.slice(0, 8) : undefined,
    wagerBadge,
    roundsPerSecond: job && run.ownerVerified ? workerRate : undefined,
    warnProgress:
      beaconState === "warn" || Boolean(job?.failure) || statusInfo.hasGap,
    shortfallBadge: gapCount > 0 ? gapCount : undefined,
    onReviewShortfall: gapCount > 0 ? () => openRunRail(false) : undefined,
    onPauseJob:
      job && run.ownerVerified && isWorking(job)
        ? () => void run.control("pause")
        : undefined,
    onResumeJob:
      job && run.ownerVerified && job.state === "paused"
        ? () => void run.control("resume")
        : undefined,
    onEndSearch:
      job && run.ownerVerified && job.expiresAt === null
        ? () => void run.control("cancel")
        : undefined,
    jobActionsDisabled: run.busy || canReconnect,
    onExtendBudget:
      canExtend && !extension ? () => openRunRail(true) : undefined,
    onAnalyze:
      terminal && !statusInfo.hasGap && saved && onAnalyze
        ? onAnalyze
        : undefined,
    // A search whose updates stopped can be replaced as well as reconnected.
    onOpenBudget:
      terminal || canReconnect ? () => openRunRail(false) : undefined,
    failureMessage: job && run.ownerVerified ? failureMessage : undefined,
    recoveryActions:
      job && run.ownerVerified ? recovery.commandActions : undefined,
    issue: run.issue || undefined,
    canReconnect,
    onReconnect: canReconnect ? run.reconnect : undefined,
    canForget: run.connection === "unavailable",
    onForget: run.connection === "unavailable" ? forget : undefined,
  };

  const progressPct =
    job && job.seedCount > 0 ? (job.cursor / job.seedCount) * 100 : 0;

  const extensionSource: Extension | undefined =
    canExtend && extension && liveSource ? liveSource : undefined;

  const railTitle =
    railMode === "bucket"
      ? "Bucket inspector"
      : railMode === "weights"
        ? "Pattern weights"
        : "Run & budget";

  function renderRail({ group, shade, isIdle }: DiscoveryInspectorContext) {
    if (!stageActive) return null;
    return (
      <StageInspector title={railTitle}>
        <div className="generation-rail-console">
          <RailSegmentedSwitcher
            railMode={railMode}
            hasGap={gapCount > 0}
            onSelectMode={onSelectRailMode}
          />
          {railMode === "bucket" ? (
            <BucketInspectorContent
              group={group}
              shade={shade}
              isIdle={isIdle}
              liveRunning={working}
              weightedPayouts={weightSnapshot?.weightedPayouts}
              dirtyPayout={weightSnapshot?.dirtyPayout}
              onInspectPayout={
                canInspectWeights ? onOpenWeightPayout : undefined
              }
              onViewTarget={onViewTarget}
              wager={wager}
            />
          ) : railMode === "run" ? (
            <RunConsoleContent
              isIdle={false}
              activeReport={activeReport}
              hasGap={statusInfo.hasGap}
              failureMessage={failureMessage}
              recovery={recovery.railRecovery}
              confirmDropOpen={confirmDrop}
              onConfirmDropChange={setConfirmDrop}
              extensionSource={extensionSource}
              onCloseExtension={
                extensionSource ? () => setExtension(false) : undefined
              }
              busy={busy}
              selectedPreset={selectedPreset}
              onSelectPreset={onSelectPreset}
              budgetDraft={budgetDraft}
              start={start}
              extend={extend}
              roundTargetsRevision={roundTargetsRevision}
              retainedFloor={retainedFloor}
              showSavedResults={run.ownerVerified}
              refinedId={refinedId}
              onAnalyze={saved && onAnalyze ? onAnalyze : undefined}
              onPlaytest={saved && onPlaytest ? onPlaytest : undefined}
            />
          ) : canInspectWeights && selection?.current ? (
            isTablet ? (
              <PoolImpactContent
                snapshot={weightSnapshot}
                report={selection.report ?? activeReport}
                hasGap={statusInfo.hasGap}
                onReviewShortfall={() => onSelectRailMode("run")}
                onCloseWeights={() => onSelectRailMode("bucket")}
              />
            ) : (
              <div className="generation-rail-weights">
                {refinedId && selection.current.id === refinedId && (
                  <p role="status" className="generation-rail-note">
                    Saved a new result. Verify it before export.
                  </p>
                )}
                <details className="generation-rail-details">
                  <summary>Pool impact</summary>
                  <div className="generation-rail-details-body">
                    <PoolImpactContent
                      snapshot={weightSnapshot}
                      report={selection.report ?? activeReport}
                      hasGap={statusInfo.hasGap}
                      onReviewShortfall={() => onSelectRailMode("run")}
                      onCloseWeights={() => onSelectRailMode("bucket")}
                    />
                  </div>
                </details>
                <WeightInspector
                  run={selection.current}
                  owner={selection.owner}
                  initialTarget={weightTarget}
                  onInspectChange={onInspectChange}
                  onSaved={onSavedWeights}
                />
              </div>
            )
          ) : (
            <div className="generation-bucket-empty">
              <h3>No saved result selected</h3>
              <p>
                Select a completed result in Run to adjust pattern weights while
                keeping exact payout math locked.
              </p>
              <button
                type="button"
                className="studio-preview-soft studio-preview-full"
                onClick={() => onSelectRailMode("run")}
              >
                Open Run console
              </button>
            </div>
          )}
        </div>
      </StageInspector>
    );
  }

  return (
    <>
      {showDiscovery ? (
        <Discovery
          frames={frames}
          placeholderGroups={placeholderGroups}
          placeholderMaxRetained={liveMaxRetained}
          runId={live.id}
          autoPlay={autoPlay}
          liveRunning={working}
          commandBar={commandBar}
          onSelectBucket={() => onSelectRailMode("bucket")}
          onViewTarget={onViewTarget}
          weightedPayouts={weightSnapshot?.weightedPayouts}
          dirtyPayout={weightSnapshot?.dirtyPayout}
          onInspectPayout={canInspectWeights ? onOpenWeightPayout : undefined}
          renderInspector={renderRail}
          wager={wager}
        />
      ) : (
        <>
          {renderRail({
            group: fallbackGroup,
            shade: vesselShade(0),
            isIdle: !activeReport,
            displayReport: activeReport ?? undefined,
          })}
          <CommandStrip {...commandBar} progressPct={progressPct} />
        </>
      )}

      {isTablet &&
        railMode === "weights" &&
        canInspectWeights &&
        selection?.current && (
          <section
            className="studio-preview-card generation-card generation-tablet-weights"
            aria-label="Pattern weights"
          >
            <WeightInspector
              run={selection.current}
              owner={selection.owner}
              initialTarget={weightTarget}
              onInspectChange={onInspectChange}
              onSaved={onSavedWeights}
            />
          </section>
        )}
    </>
  );
}

function GenerateWorkspace({
  draft,
  owner,
  onViewTarget,
  onAnalyze,
  onPlaytest,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  owner: string;
  onViewTarget?:
    ((group: GenerationReport["groups"][number]) => void) | undefined;
  onAnalyze?: (() => void) | undefined;
  onPlaytest?: (() => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const tourHost = useTourHost();
  const savedGameId = useStudioSavedGameId();
  const storage = selection?.storage ?? "persistent";
  const {
    active: stageActive,
    openInspector,
    closeInspector,
  } = useStageInspector();
  const isTablet = useIsTabletViewport();
  const isPhone = useIsPhoneViewport();
  const revisionValue = useStudioSelector(draft.revision, ({ value }) => value);
  const activeTarget = useMemo(
    () => (revisionValue ? resolveActiveTargets(revisionValue) : null),
    [revisionValue],
  );
  const targets = activeTarget?.mix;
  const wager = activeTarget?.wager ?? baseWager;
  const wagerBadge = activeTarget?.active
    ? `${formatWagerMultiple(activeTarget.wager)} ${activeTarget.active.label}`
    : undefined;
  const roundTargetsRevision = useStudioSelector(draft.revision, ({ id }) =>
    activeTarget?.mix.roundTargets?.length ? id : undefined,
  );
  const retainedFloor = useMemo(
    () => (targets ? retainedOutcomesFloor(targets, wager) : 0),
    [targets, wager],
  );
  const defaultPreset: PresetName = "Standard";
  const [selectedPreset, setSelectedPreset] =
    useState<PresetName>(defaultPreset);
  const [customMode, setCustomMode] = useState(false);
  const [customBudget, setCustomBudget] = useState<Budget>(() => ({
    seedBudget: presets[defaultPreset].seedBudget,
    maxRetained: presets[defaultPreset].maxRetained,
    seconds: presets[defaultPreset].seconds,
  }));
  const [approvedRevision, setApprovedRevision] = useState<number>();
  const budgetDraft: BudgetDraftState = {
    customMode,
    customBudget,
    approvedRevision,
    setCustomMode,
    setCustomBudget,
    setApprovedRevision,
  };
  const placeholderGroups = useMemo(
    () =>
      buildPlaceholderGroups(
        targets,
        presets[selectedPreset].maxRetained,
        wager,
      ),
    [selectedPreset, targets, wager],
  );
  const [live, setLive] = useState(() =>
    storage === "memory"
      ? readLiveGeneration(owner, "memory")
      : readLiveGeneration(owner),
  );
  const [launchedJobId, setLaunchedJobId] = useState<string | null>(null);
  const [railMode, setRailMode] = useState<RailMode>(() =>
    live ? "bucket" : "run",
  );
  const [weightTarget, setWeightTarget] = useState<WeightInspectorTarget>();
  const [weightSnapshot, setWeightSnapshot] =
    useState<WeightInspectorSnapshot | null>(null);
  const [refinedId, setRefinedId] = useState<string>();
  const targetToken = useRef(0);
  const autoOpenedIdleRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [savedExtension, setSavedExtension] = useState(false);
  const [savedConfirmDrop, setSavedConfirmDrop] = useState(false);
  const canEditDraft = typeof draft.edit === "function";
  const action = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      if (action.current) {
        action.current.abort();
        action.current = null;
        setBusy(false);
      }
    },
    [],
  );

  // Auto-open the right rail to Search console on idle desktop mount.
  useEffect(() => {
    if (
      !stageActive ||
      autoOpenedIdleRef.current ||
      live ||
      window.matchMedia("(max-width: 640px)").matches
    ) {
      return;
    }
    autoOpenedIdleRef.current = true;
    setRailMode("run");
    openInspector();
  }, [live, openInspector, stageActive]);

  const handleSelectRailMode = useCallback((mode: RailMode) => {
    setRailMode(mode);
    if (mode === "weights") {
      emitTourEvent({ type: "generate:weights" });
    } else {
      setWeightTarget(undefined);
    }
  }, []);

  const handleOpenWeightPayout = useCallback(
    (groupId: string, payout: bigint) => {
      targetToken.current += 1;
      setWeightTarget({ groupId, payout, token: targetToken.current });
      setRailMode("weights");
      emitTourEvent({ type: "generate:weights" });
      openInspector();
    },
    [openInspector],
  );

  const handleSavedWeights = useCallback(
    (run: SavedGenerationRun, report: GenerationReport) => {
      selection?.select(run, report);
      setRefinedId(run.id);
    },
    [selection],
  );

  function publish(next: LiveGeneration | null) {
    setLive(next);
    if (storage === "memory") writeLiveGeneration(owner, next, "memory");
    else writeLiveGeneration(owner, next);
  }

  async function enqueue(
    id: string,
    budget: Budget,
    send: (signal: AbortSignal) => Promise<GenerationJob>,
    onAdmitted?: () => void,
  ) {
    if (action.current) return;
    const request = new AbortController();
    const { signal } = request;
    action.current = request;
    setBusy(true);
    setIssue("");
    try {
      let job;
      try {
        job = await send(signal);
      } catch (error) {
        if (
          signal.aborted ||
          error instanceof GenerationEvidenceError ||
          (error instanceof GenerationRequestError && error.status < 500)
        )
          throw error;
        try {
          await requireGenerationOwner(owner, signal);
          job = await readGenerationJob(id, signal);
        } catch (recovery) {
          if (!missingGeneration(recovery)) throw recovery;
          job = await send(signal);
        }
      }
      if (signal.aborted) return;
      onAdmitted?.();
      const next = {
        id,
        seconds: budget.seconds,
        inputDigest: job.inputDigest,
      };
      if (storage === "memory") renewGenerationDeadline(owner, next, "memory");
      else renewGenerationDeadline(owner, next);
      setLaunchedJobId(id);
      setSavedExtension(false);
      setSavedConfirmDrop(false);
      setRailMode("bucket");
      publish(next);
      if (isPhone) {
        closeInspector();
      }
      emitTourEvent({ type: "generate:started", jobId: id });
    } catch (error) {
      unregisterTourEphemeralJob(id);
      if (!signal.aborted) setIssue(generationMessage(error));
      emitTourEvent({ type: "generate:failed", jobId: id });
    } finally {
      if (!signal.aborted) {
        action.current = null;
        setBusy(false);
      }
    }
  }

  function canSearch(approvedRevision?: number) {
    const { id: revisionId, value: current } = draft.revision.get();
    const resolved = resolveActiveTargets(current);
    if (resolved.mix.roundTargets?.length && revisionId !== approvedRevision) {
      setIssue(
        "Choose payout-only search to proceed with complete-round targets applied.",
      );
      return false;
    }
    return true;
  }

  function start(budget: Budget, approvedRevision?: number) {
    if (!canSearch(approvedRevision)) return;
    const current = draft.revision.get().value;
    const resolved = resolveActiveTargets(current);
    const id = newGenerationId();
    const authoring: unknown = JSON.parse(linesAuthoringJson(current));
    const plan = feasibilityPlan(
      buildAllocationLedger(resolved.mix, resolved.wager),
    );
    const { seedBudget, maxRetained } = budget;
    const ephemeral = Boolean(tourHost?.active);
    const settings: GenerationSettings = {
      seedPrefix: ephemeral
        ? [...orchardFreeSpinsTourSeedPrefix]
        : Array.from(crypto.getRandomValues(new Uint8Array(24))),
      seedBudget,
      maxRetained,
      evidenceSeeds: Math.min(64, seedBudget),
      enumerationLimit: 10_000,
      retentionPolicy: "per-bucket",
    };
    if (ephemeral) {
      registerTourEphemeralJob(id, () =>
        changeGenerationJob(
          id,
          "cancel",
          owner,
          AbortSignal.timeout(5_000),
        ).then(
          () => undefined,
          () => undefined,
        ),
      );
    }
    const gameId = !ephemeral ? savedGameId : undefined;
    void enqueue(id, budget, (signal) =>
      submitGeneration(
        {
          owner,
          id,
          draft: authoring,
          plan,
          settings,
          ...(gameId !== undefined ? { gameId } : {}),
          ...(ephemeral ? { ephemeral: true } : {}),
        },
        signal,
      ),
    );
  }

  function extend(
    source: Extension,
    { seedBudget, maxRetained, seconds }: Budget,
    approvedRevision?: number,
  ) {
    if (!canSearch(approvedRevision)) return;
    const id = newGenerationId();
    const budget = { seedBudget, maxRetained, seconds };
    void enqueue(id, budget, (signal) =>
      extendGenerationJob(
        source.id,
        { owner, id, seedBudget, maxRetained },
        signal,
      ),
    );
  }

  function reclassify(
    sourceId: string,
    report: GenerationReport,
    nextTargets: LinesAllocationInput,
    editLabel: string,
    approvedRevision?: number,
  ) {
    if (!canSearch(approvedRevision)) return;
    const current = draft.revision.get().value;
    const resolved = resolveActiveTargets(current);
    const id = newGenerationId();
    const plan = feasibilityPlan(
      buildAllocationLedger(nextTargets, resolved.wager),
    );
    const budget: Budget = {
      seedBudget: report.seedBudget,
      maxRetained: report.maxRetained,
      seconds: presets.Standard.seconds,
    };
    void enqueue(
      id,
      budget,
      async (signal) => {
        const { mathHash } = await resolveLines(linesAuthoringJson(current));
        if (signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (mathHash !== report.snapshotHash) {
          throw new GenerationEvidenceError(
            "Game rules changed since this search. Start a new search to apply updated targets.",
          );
        }
        return reclassifyGenerationJob(
          sourceId,
          { owner, id, mathHash: report.snapshotHash, plan },
          signal,
        );
      },
      () => {
        if (typeof draft.edit === "function") {
          draft.edit(editLabel, (value) =>
            withActiveTargets(value, nextTargets),
          );
        }
      },
    );
  }

  const openRunRail = useCallback(() => {
    setRailMode("run");
    openInspector();
  }, [openInspector]);

  const savedReport = selection?.report ?? null;
  const savedRunId = selection?.current?.id ?? null;
  useEffect(() => {
    setSavedExtension(false);
    setSavedConfirmDrop(false);
  }, [savedRunId]);
  const canInspectWeights = Boolean(selection?.current && savedReport);
  const savedStatus = savedReport
    ? summarizeStatus(savedReport)
    : { hasGap: false, label: "Ready" };
  const savedFailure = savedReport ? inferredReportFailure(savedReport) : null;
  const savedFailureMessage = describeGenerationFailure(
    savedFailure,
    savedReport,
  );
  const savedSource: Extension | null =
    savedReport && savedStatus.hasGap && selection?.current
      ? {
          id: selection.current.id,
          seedCount: savedReport.seedBudget,
          maxRetained: savedReport.maxRetained,
          failure: savedFailure,
          retentionPolicy: savedReport.retentionPolicy,
        }
      : null;
  const canExtendSaved = Boolean(savedSource && canExtendSource(savedSource));
  const savedRecovery = buildRecoveryModel({
    source: savedSource,
    report: savedStatus.hasGap ? savedReport : null,
    targets,
    wager,
    canEditDraft,
    retainedFloor,
    busy,
    payoutOnly: roundTargetsRevision !== undefined,
    onQuickExtend: (source, budget) => extend(source, budget),
    onOpenExtension: () => {
      setSavedExtension(true);
      openRunRail();
    },
    onReclassify: reclassify,
    onOpenDropConfirm: () => {
      setSavedConfirmDrop(true);
      openRunRail();
    },
    onViewTarget,
  });
  const savedFrames = useMemo(
    () => (savedReport ? [{ time: 0, segment: 0, report: savedReport }] : []),
    [savedReport],
  );
  const savedGapCount =
    savedReport && savedStatus.hasGap
      ? Math.max(
          savedReport.shortfalls.length + savedReport.missingKeys,
          shortfallCount(savedReport) > 0 ? 1 : 0,
        )
      : 0;
  const isWorkspaceIdle = !live && !savedReport;
  const activePresetBudget = presets[selectedPreset];
  const idleCommandBar: Omit<CommandStripProps, "vcr" | "progressPct"> = {
    statusText: savedReport
      ? savedStatus.hasGap
        ? "Budget reached"
        : "Quotas filled"
      : "Ready to discover",
    beaconState: savedReport ? (savedStatus.hasGap ? "warn" : "done") : "idle",
    cursor: null,
    idleSummary: savedReport
      ? `${savedReport.searched.toLocaleString()} / ${savedReport.seedBudget.toLocaleString()} seeds`
      : `0 / ${activePresetBudget.seedBudget.toLocaleString()} seeds · ${selectedPreset}`,
    jobIdShort: selection?.current
      ? selection.current.id.slice(0, 8)
      : undefined,
    wagerBadge,
    warnProgress: Boolean(savedReport && savedStatus.hasGap),
    shortfallBadge: savedGapCount > 0 ? savedGapCount : undefined,
    onReviewShortfall: savedGapCount > 0 ? openRunRail : undefined,
    onExtendBudget:
      canExtendSaved && !savedExtension
        ? () => {
            setSavedExtension(true);
            openRunRail();
          }
        : undefined,
    failureMessage: savedStatus.hasGap ? savedFailureMessage : undefined,
    recoveryActions: savedStatus.hasGap
      ? savedRecovery.commandActions
      : undefined,
    onStartDefault:
      !savedReport && roundTargetsRevision === undefined
        ? () =>
            start({
              seedBudget: activePresetBudget.seedBudget,
              maxRetained: activePresetBudget.maxRetained,
              seconds: activePresetBudget.seconds,
            })
        : undefined,
    startDisabled: busy || retainedFloor > activePresetBudget.maxRetained,
    onAnalyze:
      savedReport && !savedStatus.hasGap && onAnalyze ? onAnalyze : undefined,
    onOpenBudget: openRunRail,
  };

  const idleRailTitle =
    railMode === "bucket"
      ? "Bucket inspector"
      : railMode === "weights"
        ? "Pattern weights"
        : savedReport
          ? "Run & budget"
          : "Search console";

  function renderIdleRail({ group, shade, isIdle }: DiscoveryInspectorContext) {
    if (!stageActive) return null;
    return (
      <StageInspector title={idleRailTitle}>
        <div className="generation-rail-console">
          <RailSegmentedSwitcher
            railMode={railMode}
            hasGap={savedGapCount > 0}
            onSelectMode={handleSelectRailMode}
          />
          {railMode === "bucket" ? (
            <BucketInspectorContent
              group={group}
              shade={shade}
              isIdle={isIdle}
              weightedPayouts={weightSnapshot?.weightedPayouts}
              dirtyPayout={weightSnapshot?.dirtyPayout}
              onInspectPayout={
                canInspectWeights ? handleOpenWeightPayout : undefined
              }
              onViewTarget={onViewTarget}
              wager={wager}
            />
          ) : railMode === "run" ? (
            <RunConsoleContent
              isIdle={!savedReport}
              activeReport={savedReport}
              hasGap={savedStatus.hasGap}
              failureMessage={
                savedStatus.hasGap ? savedFailureMessage : undefined
              }
              recovery={savedRecovery.railRecovery}
              confirmDropOpen={savedConfirmDrop}
              onConfirmDropChange={setSavedConfirmDrop}
              extensionSource={
                canExtendSaved && savedExtension && savedSource
                  ? savedSource
                  : undefined
              }
              onCloseExtension={
                savedExtension ? () => setSavedExtension(false) : undefined
              }
              busy={busy}
              selectedPreset={selectedPreset}
              onSelectPreset={setSelectedPreset}
              budgetDraft={budgetDraft}
              start={start}
              extend={extend}
              roundTargetsRevision={roundTargetsRevision}
              retainedFloor={retainedFloor}
              showSavedResults={true}
              refinedId={refinedId}
              onAnalyze={savedReport && onAnalyze ? onAnalyze : undefined}
              onPlaytest={savedReport && onPlaytest ? onPlaytest : undefined}
            />
          ) : canInspectWeights && selection?.current ? (
            isTablet ? (
              <PoolImpactContent
                snapshot={weightSnapshot}
                report={savedReport}
                hasGap={savedStatus.hasGap}
                onReviewShortfall={() => handleSelectRailMode("run")}
                onCloseWeights={() => handleSelectRailMode("bucket")}
              />
            ) : (
              <div className="generation-rail-weights">
                {refinedId && selection.current.id === refinedId && (
                  <p role="status" className="generation-rail-note">
                    Saved a new result. Verify it before export.
                  </p>
                )}
                <details className="generation-rail-details">
                  <summary>Pool impact</summary>
                  <div className="generation-rail-details-body">
                    <PoolImpactContent
                      snapshot={weightSnapshot}
                      report={savedReport}
                      hasGap={savedStatus.hasGap}
                      onReviewShortfall={() => handleSelectRailMode("run")}
                      onCloseWeights={() => handleSelectRailMode("bucket")}
                    />
                  </div>
                </details>
                <WeightInspector
                  run={selection.current}
                  owner={selection.owner}
                  initialTarget={weightTarget}
                  onInspectChange={setWeightSnapshot}
                  onSaved={handleSavedWeights}
                />
              </div>
            )
          ) : (
            <div className="generation-bucket-empty">
              <h3>No saved result selected</h3>
              <p>
                Start a search or select a saved result in Run to adjust pattern
                weights while keeping exact payout math locked.
              </p>
              <button
                type="button"
                className="studio-preview-soft studio-preview-full"
                onClick={() => handleSelectRailMode("run")}
              >
                Open Search console
              </button>
            </div>
          )}
        </div>
      </StageInspector>
    );
  }

  return (
    <div
      className={`generation-workspace${isWorkspaceIdle ? " generation-is-idle" : ""}`}
    >
      {roundTargetsRevision !== undefined && (
        <p role="status" className="generation-inline-notice">
          Searches and saved results cover payout targets only. Check
          complete-round targets in Targets.
        </p>
      )}
      {issue && (
        <p role="alert" className="generation-inline-alert">
          {issue}
        </p>
      )}
      {live ? (
        <LiveJob
          key={live.id}
          live={live}
          owner={owner}
          autoPlay={launchedJobId === live.id}
          placeholderGroups={placeholderGroups}
          selectedPreset={selectedPreset}
          onSelectPreset={setSelectedPreset}
          budgetDraft={budgetDraft}
          start={start}
          extend={extend}
          reclassify={reclassify}
          targets={targets}
          wager={wager}
          wagerBadge={wagerBadge}
          canEditDraft={canEditDraft}
          busy={busy}
          roundTargetsRevision={roundTargetsRevision}
          retainedFloor={retainedFloor}
          railMode={railMode}
          onSelectRailMode={handleSelectRailMode}
          weightTarget={weightTarget}
          weightSnapshot={weightSnapshot}
          onOpenWeightPayout={handleOpenWeightPayout}
          onInspectChange={setWeightSnapshot}
          onSavedWeights={handleSavedWeights}
          refinedId={refinedId}
          isTablet={isTablet}
          onViewTarget={onViewTarget}
          onAnalyze={onAnalyze}
          onPlaytest={onPlaytest}
          forget={() => publish(null)}
        />
      ) : (
        <>
          <Discovery
            frames={savedFrames}
            placeholderGroups={placeholderGroups}
            placeholderMaxRetained={activePresetBudget.maxRetained}
            runId={selection?.current?.id}
            commandBar={idleCommandBar}
            beforeRunbox={
              isWorkspaceIdle && isPhone ? (
                <PhoneLaunchStrip
                  selectedPreset={selectedPreset}
                  onSelectPreset={setSelectedPreset}
                  disabled={
                    busy || retainedFloor > activePresetBudget.maxRetained
                  }
                  payoutOnly={roundTargetsRevision !== undefined}
                  onLaunch={() => {
                    if (roundTargetsRevision !== undefined) {
                      openRunRail();
                    } else {
                      if (isCategoryAudible("generation")) unlockAudio();
                      start({
                        seedBudget: activePresetBudget.seedBudget,
                        maxRetained: activePresetBudget.maxRetained,
                        seconds: activePresetBudget.seconds,
                      });
                    }
                  }}
                />
              ) : undefined
            }
            onSelectBucket={() => handleSelectRailMode("bucket")}
            onViewTarget={onViewTarget}
            weightedPayouts={weightSnapshot?.weightedPayouts}
            dirtyPayout={weightSnapshot?.dirtyPayout}
            onInspectPayout={
              canInspectWeights ? handleOpenWeightPayout : undefined
            }
            renderInspector={renderIdleRail}
            wager={wager}
          />
          {isTablet &&
            railMode === "weights" &&
            canInspectWeights &&
            selection?.current && (
              <section
                className="studio-preview-card generation-card generation-tablet-weights"
                aria-label="Pattern weights"
              >
                <WeightInspector
                  run={selection.current}
                  owner={selection.owner}
                  initialTarget={weightTarget}
                  onInspectChange={setWeightSnapshot}
                  onSaved={handleSavedWeights}
                />
              </section>
            )}
        </>
      )}
    </div>
  );
}

export function Generate({
  draft,
  stage,
  available,
  openStage,
  openPlaytest,
}: EditorProps<LinesDraft>) {
  const selection = useGenerationSelection();
  const onViewTarget = available.includes("targets")
    ? (group: GenerationReport["groups"][number]) => {
        const targets = resolveActiveTargets(draft.revision.get().value).mix;
        const firstPayout = group.buckets[0]?.payout;
        if (group.id === "0" || firstPayout === 0n) {
          draft.select(targetSelection({ range: -1 }));
        } else if (firstPayout !== undefined) {
          const index = targets.ranges.findIndex(
            (range) => range.lower <= firstPayout && firstPayout <= range.upper,
          );
          if (index >= 0) {
            draft.select(targetSelection({ range: index }));
          }
        }
        openStage("targets");
      }
    : undefined;
  return selection ? (
    <>
      <GenerateWorkspace
        key={selection.owner}
        draft={draft}
        owner={selection.owner}
        onViewTarget={onViewTarget}
        onAnalyze={
          available.includes("analyze") ? () => openStage("analyze") : undefined
        }
        onPlaytest={
          openPlaytest
            ? () => openPlaytest({ fromStage: "generate" })
            : undefined
        }
      />
    </>
  ) : (
    <section
      className="studio-preview-card generation-card"
      aria-label={`Stage ${stage}`}
    >
      <h2>Generation</h2>
      <p>Sign in to run searches for this draft.</p>
    </section>
  );
}
