import type { GenerationReport } from "../../runs/report";
import { PoolSummary, Shortfalls } from "../discovery";
import { presetOrder, presets } from "./presets";
import type { Budget, Extension, PresetName } from "./presets";
import { RailBudgetForm, RailSavedResults } from "./rail";
import type { BudgetDraftState } from "./rail";
import { RunShortfallBreakdown } from "./recovery-model";
import type { RunRecoveryActions } from "./recovery-model";

const percentFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 4,
});

export function RunConsoleContent({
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

export function PhoneLaunchStrip({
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
