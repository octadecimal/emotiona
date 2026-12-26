import { statusClassName } from "@slotbench/ui/status";
import { MenuItem, menuClassName } from "@slotbench/ui/menu";
import { Button, buttonClassName } from "@slotbench/ui/button";
import { Field, SelectField } from "@slotbench/ui/field";
import { PanelBody, PanelHeader, panelClassName } from "@slotbench/ui/panel";
import { Chip } from "@slotbench/ui/chip";
import * as Popover from "@radix-ui/react-popover";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  generationMessage,
  newGenerationId,
  requireGenerationOwner,
} from "../runs/client";
import { useTrackRun } from "../runs/draft-runs";
import { useGenerationSelection } from "../runs/selection";
import { resolveLines } from "../round-contract/resolution";
import { useStudioValue, type StudioDraft } from "../model/draft";
import { useStudioSavedGameId } from "../stage-kit/saved-game-id";
import { useStageInspector } from "../stage-kit/inspector-slot";
import type { LinesDraft } from "../model/lines-draft";
import {
  effectiveModeId,
  enabledModes,
  linesMode,
  modeLabel,
} from "../model/mode-overrides";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import { useAnalyzeViewActions } from "../model/analyze-actions";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import { StrokeIcon } from "../stage-kit/icons";
import { SweepChart } from "./sweep-chart";
import "./parameter-sweep.css";
import {
  adoptSweepPoint,
  hasAppliedRoundTargets,
  prepareSweep,
  previewSweep,
  runSweep,
  sweepBudgets,
  sweepParameterFamilyLabels,
  sweepParameters,
  sweepPointCounts,
  type PreparedSweep,
  type SweepParameter,
  type SweepParameterFamily,
} from "./sweep";
import {
  deriveSweepNaturalSeed,
  runSweepPoint,
  sweepNaturalSampleRounds,
  type PointResult,
  type SweepFeatureMetric,
} from "./sweep-jobs";
import { useDismissable } from "../stage-kit/dismissal";

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const compactDecimal = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});

const familyOrder: readonly SweepParameterFamily[] = [
  "awards",
  "weights",
  "free-spins",
  "hold-spin",
  "grid-effects",
];

export type SweepMetric =
  | "naturalRtp"
  | "finalRtp"
  | "hitRate"
  | "volatility"
  | "featureEntry"
  | "coverage"
  | "largestWeight";

export type SweepMetricSource = "natural" | "final";

export type SweepFeatureContext = {
  readonly hasFeatureData: boolean;
  readonly hasPlottableFeatureData: boolean;
  readonly isMultiFeature: boolean;
  readonly featurePaths: readonly (readonly string[])[];
  readonly scopedFeatureModeId: string | null;
  readonly scopedFeatureLabel: string | null;
  readonly hasNaturalFeatureRate: boolean;
  readonly hasPlottableFinalFeatureRate: boolean;
};

function pointLabel(index: number, count: number, centerIndex: number): string {
  if (index === centerIndex) return "Center";
  if (index === 0) return "Lower";
  if (index === count - 1) return "Upper";
  return `Point ${index + 1}`;
}

function pointValueLabel(point: Pick<PointResult, "value" | "valueLabel">) {
  return point.valueLabel ?? `${point.value}×`;
}

function percent(value: number | undefined) {
  return value === undefined ? "—" : `${decimal.format(value)}%`;
}

function wagerSd(value: number | undefined) {
  return value === undefined ? "—" : `${decimal.format(value)}×`;
}

function signedPoints(delta: number | undefined) {
  if (delta === undefined) return "—";
  const formatted = decimal.format(Math.abs(delta));
  if (delta > 0) return `+${formatted} pp`;
  if (delta < 0) return `−${formatted} pp`;
  return "+0 pp";
}

function signedWager(delta: number | undefined) {
  if (delta === undefined) return "—";
  const formatted = decimal.format(Math.abs(delta));
  if (delta > 0) return `+${formatted}×`;
  if (delta < 0) return `−${formatted}×`;
  return "+0×";
}

function formatMetricValue(value: number | undefined, unit: "%" | "×"): string {
  return unit === "×" ? wagerSd(value) : percent(value);
}

function formatMetricDelta(delta: number | undefined, unit: "%" | "×"): string {
  return unit === "×" ? signedWager(delta) : signedPoints(delta);
}

function metricNote(
  delta: number | undefined,
  precision: number,
  reference: "center" | "target",
) {
  if (delta === undefined) return undefined;
  if (delta === 0) return reference === "target" ? "on target" : "no change";
  const direction = delta < 0 ? "below" : "above";
  const magnitude = Math.abs(delta);
  const minimum = 10 ** -precision;
  if (magnitude < minimum)
    return `<${minimum.toFixed(precision)} pp ${direction} ${reference}`;
  if (reference === "target")
    return `${magnitude.toFixed(precision)} pp ${direction} target`;
  return `${delta < 0 ? "−" : "+"}${magnitude.toFixed(precision)} pts`;
}

function compactStatusLabel(status: PointResult["status"]): string {
  switch (status) {
    case "ready":
      return "Not run";
    case "submitting":
      return "Submitting";
    case "queued":
      return "Queued";
    case "running":
      return "Running";
    case "paused":
      return "Paused";
    case "succeeded":
      return "Done";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
    case "rejected":
      return "Rejected";
    case "unconfirmed":
      return "Unconfirmed";
  }
}

function SweepPointStatus({ status }: { status: PointResult["status"] }) {
  const label = compactStatusLabel(status);
  const tone =
    status === "succeeded"
      ? "passed"
      : status === "failed" || status === "rejected"
        ? "failed"
        : status === "ready" || status === "cancelled"
          ? "skipped"
          : status === "unconfirmed"
            ? "attention"
            : "in-progress";
  return (
    <span className="sweep-point-status" title={label} data-state={status}>
      <span aria-hidden="true" className={statusClassName()} data-status={tone}>
        {tone === "in-progress" && (
          <StrokeIcon>
            <circle cx="12" cy="12" r="8" />
            <path d="M12 8v4l3 2" />
          </StrokeIcon>
        )}
      </span>
      <span className={tone === "passed" ? "sweep-sr-only" : "ui-label"}>
        {label}
      </span>
    </span>
  );
}

function pointUnavailableReason(point: PointResult) {
  switch (point.status) {
    case "ready":
      return "This point has not run.";
    case "succeeded":
      return point.resultDigest
        ? undefined
        : "This point has no verified result.";
    case "rejected":
      return "This point was rejected.";
    case "failed":
      return "This point failed.";
    case "cancelled":
      return "This point was cancelled.";
    case "unconfirmed":
      return "This point’s result could not be confirmed.";
    case "paused":
      return "This point is paused.";
    default:
      return "This point is still in progress.";
  }
}

function boundUnitSuffix(parameter: SweepParameter | undefined): string {
  if (!parameter) return "";
  if (
    parameter.kind === "free-spins" &&
    parameter.field === "multiplierIncrement"
  ) {
    return " (+×)";
  }
  if (parameter.unit === "×") return " (× wager)";
  return ` (${parameter.unit})`;
}

function parameterModeScopeText(
  draft: LinesDraft,
  parameter: SweepParameter,
): string {
  if (parameter.modeId === "game") return "Game-level";
  return modeLabel(draft, parameter.modeId);
}

function expectsSampledNatural(
  draft: LinesDraft,
  enumerationLimit: number,
): boolean {
  if (
    draft.freeSpins ||
    draft.holdSpin ||
    draft.gridEffects ||
    draft.winRules ||
    draft.source === "independent"
  ) {
    return true;
  }
  let combinations = 1;
  for (const strip of draft.strips) {
    combinations *= strip.length;
    if (combinations > enumerationLimit) return true;
  }
  return false;
}

function featurePathKey(path: readonly string[]): string {
  return path.join("\0");
}

function featurePathLabel(path: readonly string[]): string {
  return path.join(" / ");
}

function findFeatureMetric(
  features: readonly SweepFeatureMetric[] | undefined,
  pathKey: string,
): SweepFeatureMetric | undefined {
  return features?.find((entry) => featurePathKey(entry.path) === pathKey);
}

export function finalFeatureEntryValue(
  point: PointResult,
  isMultiFeature: boolean,
  scopedFeatureModeId: string | null,
): number | undefined {
  if (point.finalFeatures === undefined) return undefined;
  if (!isMultiFeature) {
    if (point.finalFeatures.length === 0) return 0;
    if (point.finalFeatures.length === 1) {
      return point.finalFeatures[0]?.entryProbability;
    }
    return undefined;
  }
  if (!scopedFeatureModeId) return undefined;
  const matches = point.finalFeatures.filter(
    (entry) => entry.path[entry.path.length - 1] === scopedFeatureModeId,
  );
  if (matches.length === 0) return 0;
  if (matches.length === 1) return matches[0]?.entryProbability;
  const direct = matches.find(
    (entry) =>
      entry.path.length === 2 &&
      entry.path[0] === linesMode.id &&
      entry.path[1] === scopedFeatureModeId,
  );
  return direct?.entryProbability;
}

export function resolveFeatureContext(
  draft: LinesDraft,
  parameter: SweepParameter,
  rows: readonly PointResult[],
): SweepFeatureContext {
  const pathMap = new Map<string, readonly string[]>();
  for (const row of rows) {
    for (const feature of row.finalFeatures ?? []) {
      const key = featurePathKey(feature.path);
      if (!pathMap.has(key)) pathMap.set(key, feature.path);
    }
  }
  const featurePaths = [...pathMap.values()];
  const configuredFeatureModes: string[] = [];
  if (draft.freeSpins) configuredFeatureModes.push(draft.freeSpins.modeId);
  if (draft.holdSpin) configuredFeatureModes.push(draft.holdSpin.modeId);
  const isMultiFeature =
    featurePaths.length > 1 || configuredFeatureModes.length > 1;

  let scopedFeatureModeId: string | null = null;
  if (!isMultiFeature) {
    scopedFeatureModeId =
      featurePaths[0]?.[featurePaths[0].length - 1] ??
      configuredFeatureModes[0] ??
      null;
  } else if (parameter.kind === "free-spins") {
    scopedFeatureModeId = draft.freeSpins?.modeId ?? "free-spins";
  } else if (parameter.kind === "hold-spin") {
    scopedFeatureModeId = draft.holdSpin?.modeId ?? "hold-spin";
  }

  const scopedFeatureLabel = scopedFeatureModeId
    ? modeLabel(draft, scopedFeatureModeId)
    : null;
  const hasAnyFeatureSignal =
    featurePaths.length > 0 ||
    configuredFeatureModes.length > 0 ||
    rows.some((row) => (row.naturalFeatureEntryRate ?? 0) > 0);
  const hasNaturalFeatureRate =
    hasAnyFeatureSignal &&
    rows.some((row) => row.naturalFeatureEntryRate !== undefined);
  const hasPlottableFinalFeatureRate =
    (featurePaths.length > 0 || configuredFeatureModes.length > 0) &&
    rows.some(
      (row) =>
        finalFeatureEntryValue(row, isMultiFeature, scopedFeatureModeId) !==
        undefined,
    );
  const hasPlottableFeatureData =
    hasNaturalFeatureRate || hasPlottableFinalFeatureRate;
  const hasFeatureData = hasPlottableFeatureData || featurePaths.length > 0;

  return {
    hasFeatureData,
    hasPlottableFeatureData,
    isMultiFeature,
    featurePaths,
    scopedFeatureModeId,
    scopedFeatureLabel,
    hasNaturalFeatureRate,
    hasPlottableFinalFeatureRate,
  };
}

export function pointMetricValue(
  point: PointResult,
  metric: SweepMetric,
  source: SweepMetricSource,
  featureContext: SweepFeatureContext,
): number | undefined {
  switch (metric) {
    case "naturalRtp":
      return point.naturalRtp;
    case "finalRtp":
      return point.assignedRtp;
    case "hitRate":
      return source === "natural" ? point.naturalHitRate : point.finalHitRate;
    case "volatility":
      return source === "natural"
        ? point.naturalVolatility
        : point.finalVolatility;
    case "featureEntry":
      return source === "natural"
        ? point.naturalFeatureEntryRate
        : finalFeatureEntryValue(
            point,
            featureContext.isMultiFeature,
            featureContext.scopedFeatureModeId,
          );
    case "coverage":
      return point.coverage;
    case "largestWeight":
      return point.largestWeight;
  }
}

function metricUnit(metric: SweepMetric): "%" | "×" {
  return metric === "volatility" ? "×" : "%";
}

function metricDisplayLabel(
  metric: SweepMetric,
  source: SweepMetricSource,
  naturalSourceKind: "exact" | "sampled" | undefined,
  featureContext: SweepFeatureContext,
): string {
  const natTag = naturalSourceKind ? ` (${naturalSourceKind})` : "";
  switch (metric) {
    case "naturalRtp":
      return `Natural RTP${natTag}`;
    case "finalRtp":
      return "Final RTP";
    case "hitRate":
      return source === "natural"
        ? `Natural Hit Rate${natTag}`
        : "Final Hit Rate";
    case "volatility":
      return source === "natural"
        ? `Natural Volatility SD${natTag}`
        : "Final Volatility (SD)";
    case "featureEntry":
      if (source === "natural") {
        return featureContext.isMultiFeature
          ? "Any-feature entry (sampled)"
          : "Natural Feature Entry (sampled)";
      }
      return featureContext.isMultiFeature && featureContext.scopedFeatureLabel
        ? `${featureContext.scopedFeatureLabel} entry (Final)`
        : "Final Feature Entry";
    case "coverage":
      return "Coverage";
    case "largestWeight":
      return "Largest round weight";
  }
}

export type ParameterSweepInspectorState = {
  readonly parameterLabel: string | null;
  readonly parameterFamily: SweepParameterFamily | null;
  readonly parameterKind: SweepParameter["kind"] | null;
  readonly modeId: string | null;
  readonly modeLabel: string | null;
  readonly willOverrideSection: boolean;
  readonly symbolId: string | null;
  readonly currentLabel: string | null;
  readonly increment: string | null;
  readonly unit: string | null;
  readonly pointCount: number;
  readonly budget: number;
  readonly rows: readonly PointResult[];
  readonly centerIndex: number;
  readonly inspectedIndex: number;
  readonly metric: SweepMetric;
  readonly metricSource: SweepMetricSource;
  readonly isMultiFeature: boolean;
  readonly hasFeatures: boolean;
  readonly studyId?: string | undefined;
  readonly setupCost?: number | undefined;
  readonly onReproduce?: (() => void) | undefined;
  readonly reproduceDisabled?: boolean | undefined;
  readonly inspection?:
    { tab: "point" | "sweep"; sequence: number } | undefined;
  readonly settings?: ReactNode;
  readonly reproducingSeeds?: number | undefined;
};

function InspectorDeltaRow({
  label,
  value,
  delta,
  unit,
  badge,
  note,
  preciseValue,
}: {
  label: string;
  value: string;
  delta?: number | undefined;
  unit?: "%" | "×";
  badge?: string | undefined;
  note?: string | undefined;
  preciseValue?: string | undefined;
}) {
  return (
    <div className="analysis-kv-row">
      <span>
        {label}
        {badge && <span className="experiment-source-badge">{badge}</span>}
      </span>
      <div className="sweep-inspector-value">
        {note && <span className="ui-label">{note}</span>}
        <strong title={preciseValue} aria-label={preciseValue}>
          {value}
        </strong>
        {delta !== undefined && unit && (
          <span className="ui-label">
            {" "}
            {delta === 0 ? "no change" : `(${formatMetricDelta(delta, unit)})`}
          </span>
        )}
      </div>
    </div>
  );
}

export function ParameterSweepInspector({
  state,
  draft,
  onOpenCompare,
}: {
  state: ParameterSweepInspectorState | null;
  draft: LinesDraft | undefined;
  onOpenCompare: () => void;
}) {
  return (
    <SweepInspectorContent
      key={state?.inspection?.sequence}
      state={state}
      draft={draft}
      onOpenCompare={onOpenCompare}
    />
  );
}

function SweepInspectorContent({
  state,
  draft,
  onOpenCompare,
}: {
  state: ParameterSweepInspectorState | null;
  draft: LinesDraft | undefined;
  onOpenCompare: () => void;
}) {
  const [tab, setTab] = useState<"point" | "sweep" | null>(null);
  const activeTab =
    tab ?? state?.inspection?.tab ?? (state?.rows.length ? "point" : "sweep");
  const tabs = (
    <div className="ui-segments" role="group" aria-label="Sweep inspector">
      <button
        type="button"
        aria-pressed={activeTab === "point"}
        onClick={() => setTab("point")}
      >
        Point
      </button>
      <button
        type="button"
        aria-pressed={activeTab === "sweep"}
        onClick={() => setTab("sweep")}
      >
        Sweep
      </button>
    </div>
  );
  if (!state) {
    return (
      <div className="analysis-inspector-body sweep-inspector">
        {tabs}
        <h2>Parameter Sweep</h2>
        <p>
          Choose a parameter across Paytable &amp; Win Rules, Weights &amp;
          Reels, Free Spins, Hold &amp; Spin, or Grid Effects and run a sweep to
          inspect how natural and final metrics respond across values.
        </p>
        <Button
          type="button"
          variant="secondary"
          wrap
          className="studio-preview-full"
          onClick={onOpenCompare}
        >
          Back to comparison
        </Button>
      </div>
    );
  }
  const symbol = state.symbolId
    ? draft?.symbols.find((item) => item.id === state.symbolId)
    : undefined;
  const inspected = state.rows[state.inspectedIndex];
  const center = state.rows[state.centerIndex];
  const familyName = state.parameterFamily
    ? sweepParameterFamilyLabels[state.parameterFamily]
    : null;

  if (!inspected) {
    return (
      <div className="analysis-inspector-body sweep-inspector">
        {tabs}
        {activeTab === "point" ? (
          <>
            <h2>No point selected</h2>
            <p>Run the sweep to inspect each point.</p>
          </>
        ) : (
          <>
            <div className="analysis-key">
              {symbol && (
                <span className="analysis-symbol-icon analysis-symbol-icon-lg">
                  <SymbolGlyph symbol={symbol} />
                </span>
              )}
              <h2>{state.parameterLabel ?? "Sweep configuration"}</h2>
            </div>
            {(familyName || state.modeLabel) && (
              <div className="experiment-inspector-tags">
                {familyName && (
                  <span className="experiment-inspector-tag">{familyName}</span>
                )}
                {state.modeLabel && (
                  <span className="experiment-inspector-tag">
                    {state.modeLabel}
                  </span>
                )}
                {state.willOverrideSection && (
                  <span className="experiment-scope-badge">
                    Override only · Base unchanged
                  </span>
                )}
              </div>
            )}
            <p>Run the sweep to inspect each point.</p>
            {state.settings}
            <div className="analysis-kv-list">
              {state.currentLabel && (
                <div className="analysis-kv-row">
                  <span>Current value</span>
                  <strong>{state.currentLabel}</strong>
                </div>
              )}
              {state.increment && (
                <div className="analysis-kv-row">
                  <span>Increment</span>
                  <strong>
                    {state.unit === "×"
                      ? `${state.increment}×`
                      : `${state.increment} ${state.unit ?? ""}`.trim()}
                  </strong>
                </div>
              )}
              <div className="analysis-kv-row">
                <span>Sweep points</span>
                <strong>{state.pointCount}</strong>
              </div>
              {!state.settings && (
                <InspectorDeltaRow
                  label="Seeds per point"
                  value={state.budget.toLocaleString()}
                />
              )}
              {state.setupCost !== undefined && (
                <InspectorDeltaRow
                  label="Search seeds"
                  value={state.setupCost.toLocaleString()}
                />
              )}
            </div>
            <p className="analysis-hint">
              Exploration only. The saved game and targets stay unchanged until
              you adopt a point.
            </p>
            <Button
              type="button"
              variant="secondary"
              wrap
              className="studio-preview-full"
              onClick={onOpenCompare}
            >
              Back to comparison
            </Button>
          </>
        )}
      </div>
    );
  }

  const diff = (
    current: number | undefined,
    baseline: number | undefined,
  ): number | undefined =>
    current !== undefined && baseline !== undefined
      ? current - baseline
      : undefined;

  const featurePathList: (readonly string[])[] = [];
  const seenFeatureKeys = new Set<string>();
  for (const row of state.rows) {
    for (const feature of row.finalFeatures ?? []) {
      const key = featurePathKey(feature.path);
      if (!seenFeatureKeys.has(key)) {
        seenFeatureKeys.add(key);
        featurePathList.push(feature.path);
      }
    }
  }

  const naturalRtpText =
    inspected.naturalRtp === undefined
      ? "—"
      : inspected.naturalRtpHalfWidth !== undefined
        ? `${percent(inspected.naturalRtp)} ± ${compactDecimal.format(inspected.naturalRtpHalfWidth)} pp`
        : percent(inspected.naturalRtp);
  const unavailable = pointUnavailableReason(inspected);
  const closerToTarget =
    inspected.targetRtp !== undefined &&
    inspected.naturalRtp !== undefined &&
    center?.naturalRtp !== undefined
      ? Math.abs(inspected.targetRtp - center.naturalRtp) -
        Math.abs(inspected.targetRtp - inspected.naturalRtp)
      : 0;

  return (
    <div className="analysis-inspector-body sweep-inspector">
      {tabs}
      {activeTab === "sweep" ? (
        <div className="analysis-kv-list">
          <h2>{state.parameterLabel ?? "Sweep"}</h2>
          <InspectorDeltaRow
            label="Current value"
            value={state.currentLabel ?? "—"}
          />
          <InspectorDeltaRow label="Points" value={String(state.pointCount)} />
          {state.studyId && (
            <InspectorDeltaRow
              label="Study"
              value={state.studyId.slice(0, 8)}
            />
          )}
          <InspectorDeltaRow
            label="Search seeds"
            value={(state.pointCount * state.budget).toLocaleString()}
          />
          <InspectorDeltaRow
            label="Seeds per point"
            value={state.budget.toLocaleString()}
          />
          {state.settings}
          {state.reproducingSeeds !== undefined && (
            <p role="status">
              Reproducing {state.currentLabel} ·{" "}
              {state.reproducingSeeds.toLocaleString()} of{" "}
              {state.budget.toLocaleString()} seeds
            </p>
          )}
          {state.onReproduce && (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={state.reproduceDisabled}
                onClick={state.onReproduce}
              >
                Reproduce {state.currentLabel}
              </Button>
              <p className="ui-label">
                Runs the current value again with the same{" "}
                {state.budget.toLocaleString()} seeds and checks that both
                artifacts match.
              </p>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="analysis-key">
            {symbol && (
              <span className="analysis-symbol-icon analysis-symbol-icon-lg">
                <SymbolGlyph symbol={symbol} />
              </span>
            )}
            <div>
              <h2>
                {state.parameterLabel} = {pointValueLabel(inspected)}
              </h2>
              <p className="ui-label">
                Point {state.inspectedIndex + 1} of {state.rows.length}
                {center ? " · currently " + pointValueLabel(center) : ""}
              </p>
            </div>
          </div>
          {unavailable && (
            <p className="sweep-inspector-note">
              {compactStatusLabel(inspected.status)} · {unavailable}{" "}
              {inspected.issue}
            </p>
          )}
          {unavailable && inspected.id && (
            <div className="analysis-kv-list">
              <InspectorDeltaRow
                label="Seeds searched"
                value={`${(inspected.cursor ?? 0).toLocaleString()} of ${state.budget.toLocaleString()}`}
              />
              <InspectorDeltaRow
                label="Run id"
                value={inspected.id.slice(0, 8)}
              />
            </div>
          )}
          {(familyName || state.modeLabel || state.willOverrideSection) && (
            <div className="experiment-inspector-tags">
              {familyName && (
                <span className="experiment-inspector-tag">{familyName}</span>
              )}
              {state.modeLabel && (
                <span className="experiment-inspector-tag">
                  {state.modeLabel}
                </span>
              )}
              {state.willOverrideSection && (
                <span className="experiment-scope-badge">
                  Override only · Base unchanged
                </span>
              )}
            </div>
          )}
          <div className="analysis-kv-list">
            <InspectorDeltaRow
              label="Natural RTP"
              value={
                inspected.naturalRtp === undefined
                  ? "—"
                  : inspected.naturalRtp.toFixed(1) + "%"
              }
              note={metricNote(
                diff(inspected.naturalRtp, center?.naturalRtp),
                1,
                "center",
              )}
              preciseValue={
                inspected.naturalRtp === undefined ? undefined : naturalRtpText
              }
            />
            <InspectorDeltaRow
              label="Natural hit rate"
              value={
                inspected.naturalHitRate === undefined
                  ? "—"
                  : inspected.naturalHitRate.toFixed(1) + "%"
              }
              note={metricNote(
                diff(inspected.naturalHitRate, center?.naturalHitRate),
                1,
                "center",
              )}
              preciseValue={
                inspected.naturalHitRate === undefined
                  ? undefined
                  : percent(inspected.naturalHitRate)
              }
            />
            <InspectorDeltaRow
              label="Final RTP"
              value={
                inspected.assignedRtp === undefined
                  ? "—"
                  : inspected.assignedRtp.toFixed(2) + "%"
              }
              note={
                inspected.assignedRtp === undefined
                  ? undefined
                  : metricNote(inspected.rtpTargetDelta, 2, "target")
              }
              preciseValue={
                inspected.assignedRtp === undefined
                  ? undefined
                  : percent(inspected.assignedRtp)
              }
            />
            <InspectorDeltaRow
              label="Largest round weight"
              value={
                inspected.largestWeight === undefined
                  ? "—"
                  : inspected.largestWeight.toFixed(1) + "%"
              }
              note={metricNote(
                diff(inspected.largestWeight, center?.largestWeight),
                1,
                "center",
              )}
              preciseValue={
                inspected.largestWeight === undefined
                  ? undefined
                  : percent(inspected.largestWeight)
              }
            />
          </div>
          {closerToTarget > 0 && (
            <p className="sweep-inspector-note">
              Natural play lands{" "}
              {closerToTarget < 0.01
                ? "less than 0.01"
                : compactDecimal.format(closerToTarget)}{" "}
              percentage points closer to the target at this value.
            </p>
          )}
          <p className="ui-label">
            Adopting changes this parameter in the draft as one edit. One Undo
            restores it. The selected run keeps its original game and plan.
          </p>
          <details className="sweep-point-evidence">
            <summary>Point evidence</summary>
            <div className="analysis-kv-list">
              {(inspected.finalHitRate !== undefined ||
                center?.finalHitRate !== undefined) && (
                <InspectorDeltaRow
                  label="Final hit rate"
                  value={percent(inspected.finalHitRate)}
                  delta={diff(inspected.finalHitRate, center?.finalHitRate)}
                  unit="%"
                />
              )}
              {(inspected.naturalVolatility !== undefined ||
                center?.naturalVolatility !== undefined) && (
                <InspectorDeltaRow
                  label="Natural volatility (SD)"
                  badge={inspected.naturalSource}
                  value={wagerSd(inspected.naturalVolatility)}
                  delta={diff(
                    inspected.naturalVolatility,
                    center?.naturalVolatility,
                  )}
                  unit="×"
                />
              )}
              {(inspected.finalVolatility !== undefined ||
                center?.finalVolatility !== undefined) && (
                <InspectorDeltaRow
                  label="Final volatility (SD)"
                  value={wagerSd(inspected.finalVolatility)}
                  delta={diff(
                    inspected.finalVolatility,
                    center?.finalVolatility,
                  )}
                  unit="×"
                />
              )}
              {state.hasFeatures &&
                (inspected.naturalFeatureEntryRate !== undefined ||
                  center?.naturalFeatureEntryRate !== undefined) && (
                  <InspectorDeltaRow
                    label={
                      state.isMultiFeature
                        ? "Any-feature entry"
                        : "Natural feature entry"
                    }
                    badge="sampled"
                    value={percent(inspected.naturalFeatureEntryRate)}
                    delta={diff(
                      inspected.naturalFeatureEntryRate,
                      center?.naturalFeatureEntryRate,
                    )}
                    unit="%"
                  />
                )}
              {featurePathList.map((path) => {
                const key = featurePathKey(path);
                const currentValue =
                  inspected.finalFeatures === undefined
                    ? undefined
                    : (findFeatureMetric(inspected.finalFeatures, key)
                        ?.entryProbability ?? 0);
                const centerValue =
                  center?.finalFeatures === undefined
                    ? undefined
                    : (findFeatureMetric(center.finalFeatures, key)
                        ?.entryProbability ?? 0);
                return (
                  <InspectorDeltaRow
                    key={key}
                    label={`Final · ${featurePathLabel(path)}`}
                    value={percent(currentValue)}
                    delta={diff(currentValue, centerValue)}
                    unit="%"
                  />
                );
              })}
              <InspectorDeltaRow
                label="Represented probability"
                value={percent(inspected.coverage)}
                delta={diff(inspected.coverage, center?.coverage)}
                unit="%"
              />
              <div className="analysis-kv-row">
                <span>Status</span>
                <strong>
                  {inspected.status === "ready"
                    ? "Not started"
                    : inspected.status}
                </strong>
              </div>
              {inspected.id && (
                <div className="analysis-kv-row">
                  <span>Run ID</span>
                  <strong>
                    <code>{inspected.id.slice(0, 8)}</code>
                  </strong>
                </div>
              )}
            </div>
          </details>
          {inspected.naturalSampleIssue && (
            <p className="analysis-provisional-status">
              Natural sample unavailable: {inspected.naturalSampleIssue}
            </p>
          )}
          {inspected.breakdownIssue && (
            <p className="analysis-provisional-status">
              Feature breakdown unavailable: {inspected.breakdownIssue}
            </p>
          )}
          {state.inspectedIndex === state.centerIndex && (
            <p className="sweep-inspector-note">
              This point is the current value.
            </p>
          )}

          <Button type="button" variant="secondary" onClick={onOpenCompare}>
            Back to comparison
          </Button>
        </>
      )}
    </div>
  );
}

function Point({
  point,
  label,
  selected,
  hasFeatures,
  isMultiFeature,
  onSelect,
}: {
  point: PointResult;
  label: string;
  selected?: boolean;
  hasFeatures: boolean;
  isMultiFeature: boolean;
  onSelect?: () => void;
}) {
  return (
    <li className={selected ? "experiment-point-active" : undefined}>
      <div className="analysis-kv-row">
        <h3>
          {label} · {pointValueLabel(point)}
        </h3>
        {onSelect && (
          <Button
            type="button"
            variant={selected ? "quiet" : "secondary"}
            wrap
            className="analysis-small-btn"
            aria-pressed={selected}
            onClick={onSelect}
          >
            {selected ? "Inspecting" : "Inspect"}
          </Button>
        )}
      </div>
      <p role="status">
        {point.status === "ready" ? "Not started" : point.status}
        {point.cursor !== undefined && ` · ${point.cursor} seeds searched`}
      </p>
      {point.issue && <p>{point.issue}</p>}
      {point.naturalSampleIssue && (
        <p className="analysis-hint">
          Natural sample: {point.naturalSampleIssue}
        </p>
      )}
      {point.breakdownIssue && (
        <p className="analysis-hint">Breakdown: {point.breakdownIssue}</p>
      )}
      {point.resultDigest && (
        <dl>
          <dt>
            Natural RTP
            {point.naturalSource && (
              <span className="experiment-source-badge">
                {point.naturalSource}
              </span>
            )}
          </dt>
          <dd>
            {point.naturalRtp === undefined
              ? "—"
              : point.naturalRtpHalfWidth !== undefined
                ? `${percent(point.naturalRtp)} ± ${compactDecimal.format(point.naturalRtpHalfWidth)} pp`
                : percent(point.naturalRtp)}
          </dd>
          <dt>Final assigned RTP</dt>
          <dd>{percent(point.assignedRtp)}</dd>
          {point.largestWeight !== undefined && (
            <>
              <dt>Largest round weight</dt>
              <dd>{percent(point.largestWeight)}</dd>
            </>
          )}
          {(point.naturalHitRate !== undefined ||
            point.finalHitRate !== undefined) && (
            <>
              <dt>Hit rate</dt>
              <dd>
                {point.naturalHitRate !== undefined &&
                point.finalHitRate !== undefined
                  ? `Nat ${percent(point.naturalHitRate)} · Fin ${percent(point.finalHitRate)}`
                  : point.naturalHitRate !== undefined
                    ? percent(point.naturalHitRate)
                    : percent(point.finalHitRate)}
              </dd>
            </>
          )}
          {(point.naturalVolatility !== undefined ||
            point.finalVolatility !== undefined) && (
            <>
              <dt>Volatility (SD)</dt>
              <dd>
                {point.naturalVolatility !== undefined &&
                point.finalVolatility !== undefined
                  ? `Nat ${wagerSd(point.naturalVolatility)} · Fin ${wagerSd(point.finalVolatility)}`
                  : point.naturalVolatility !== undefined
                    ? wagerSd(point.naturalVolatility)
                    : wagerSd(point.finalVolatility)}
              </dd>
            </>
          )}
          {hasFeatures && point.naturalFeatureEntryRate !== undefined && (
            <>
              <dt>
                {isMultiFeature
                  ? "Any-feature entry (sampled)"
                  : "Natural feature entry (sampled)"}
              </dt>
              <dd>{percent(point.naturalFeatureEntryRate)}</dd>
            </>
          )}
          {(point.finalFeatures ?? []).map((feature) => (
            <div key={featurePathKey(feature.path)}>
              <dt>Final · {featurePathLabel(feature.path)}</dt>
              <dd>
                {percent(feature.entryProbability)} (
                {decimal.format(feature.visitsPerRound)} visits/round)
              </dd>
            </div>
          ))}
          <dt>Represented probability</dt>
          <dd>{percent(point.coverage)}</dd>
        </dl>
      )}
      {point.id && (
        <details>
          <summary>Point provenance</summary>
          <dl>
            <dt>Run ID</dt>
            <dd>
              <code>{point.id}</code>
            </dd>
            {point.math && (
              <>
                <dt>Math snapshot</dt>
                <dd>
                  <code>{point.math}</code>
                </dd>
              </>
            )}
            {point.inputDigest && (
              <>
                <dt>Input digest</dt>
                <dd>
                  <code>{point.inputDigest}</code>
                </dd>
              </>
            )}
            {point.resultDigest && (
              <>
                <dt>Result digest</dt>
                <dd>
                  <code>{point.resultDigest}</code>
                </dd>
              </>
            )}
            {point.naturalSampleRounds !== undefined && (
              <>
                <dt>Natural CRN sample</dt>
                <dd>{point.naturalSampleRounds.toLocaleString()} rounds</dd>
              </>
            )}
            {point.naturalSeed && (
              <>
                <dt>Natural CRN seed</dt>
                <dd>
                  <code>{point.naturalSeed}</code>
                </dd>
              </>
            )}
          </dl>
        </details>
      )}
    </li>
  );
}

type Study = {
  id: string;
  sweep: PreparedSweep;
  label: string;
  lower: string;
  upper: string;
  editorMode: string;
};

function setupBounds(parameter: SweepParameter, lower: string, upper: string) {
  const unit = parameter.unit;
  const valueLabel = (value: string) =>
    unit === "×" ? value + "×" : `${value} ${unit ?? ""}`.trim();
  return `${valueLabel(lower)} to ${valueLabel(upper)}`;
}

export function ParameterSweep({
  draft,
  owner,
  inspectorSettings = false,
  onInspectorStateChange,
}: {
  draft: StudioDraft<LinesDraft>;
  owner: string;
  inspectorSettings?: boolean;
  onInspectorStateChange?: (state: ParameterSweepInspectorState) => void;
}) {
  const { openInspector } = useStageInspector();
  const pointIssueId = useId();
  const phone = usePhoneLayout();
  const [editing, setEditing] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const selection = useGenerationSelection();
  const savedGameId = useStudioSavedGameId();
  const track = useTrackRun();
  const revision = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const storedMode = useStudioValue(draft.mode);
  const [target, setTarget] = useState("");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [pointCount, setPointCount] = useState<number>(5);
  const [budget, setBudget] = useState(64);
  const [approvedRevision, setApprovedRevision] = useState<typeof revision>();
  const [study, setStudy] = useState<Study>();
  const [rows, setRows] = useState<readonly PointResult[]>([]);
  const [inspectedIndex, setInspectedIndex] = useState(0);
  const [metric, setMetric] = useState<SweepMetric>("naturalRtp");
  const [metricSource, setMetricSource] =
    useState<SweepMetricSource>("natural");
  const [moreOpen, setMoreOpen] = useState(false);
  const moreShown = useDismissable(moreOpen, () => setMoreOpen(false));
  const [repeat, setRepeat] = useState<PointResult>();
  const [operation, setOperation] = useState<"sweep" | "reproduce" | null>(
    null,
  );
  const busy = operation !== null;
  const [followPoint, setFollowPoint] = useState(false);
  const [inspection, setInspection] =
    useState<ParameterSweepInspectorState["inspection"]>();
  const requestInspectorTab = useCallback((tab: "point" | "sweep") => {
    setInspection((current) => ({
      tab,
      sequence: (current?.sequence ?? 0) + 1,
    }));
  }, []);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(
    () => draft.revision.subscribe(() => setApprovedRevision(undefined)),
    [draft],
  );

  const activeMode = effectiveModeId(revision.value, storedMode);
  const parameters = useMemo(
    () => sweepParameters(revision.value, activeMode),
    [revision.value, activeMode],
  );
  const previousModeRef = useRef(activeMode);
  useEffect(() => {
    if (previousModeRef.current === activeMode) return;
    previousModeRef.current = activeMode;
    setIssue("");
    const nextParam = parameters.find(({ key }) => key === target);
    if (nextParam) {
      setLower(nextParam.defaultLower);
      setUpper(nextParam.defaultUpper);
    } else if (target !== "") {
      setTarget("");
      setLower("");
      setUpper("");
    }
  }, [activeMode, parameters, target]);
  const groupedParameters = useMemo(
    () =>
      familyOrder
        .map((family) => ({
          family,
          label: sweepParameterFamilyLabels[family],
          items: parameters.filter((param) => param.family === family),
        }))
        .filter((group) => group.items.length > 0),
    [parameters],
  );
  const selected = parameters.find(({ key }) => key === target);
  const centerIndex = study?.sweep.centerIndex ?? 0;
  const center = study ? rows[centerIndex] : undefined;
  const needsPayoutConsent = hasAppliedRoundTargets(revision.value);
  const payoutApproved = approvedRevision === revision;

  const featureContext: SweepFeatureContext = useMemo(() => {
    if (!study) {
      return {
        hasFeatureData: false,
        hasPlottableFeatureData: false,
        isMultiFeature: false,
        featurePaths: [],
        scopedFeatureModeId: null,
        scopedFeatureLabel: null,
        hasNaturalFeatureRate: false,
        hasPlottableFinalFeatureRate: false,
      };
    }
    return resolveFeatureContext(
      study.sweep.source.value,
      study.sweep.parameter,
      rows,
    );
  }, [study, rows]);

  const naturalSourceKind = rows.find(
    (row) => row.naturalSource,
  )?.naturalSource;
  const hasNaturalRtp = rows.some((row) => row.naturalRtp !== undefined);
  const hasNaturalHit = rows.some((row) => row.naturalHitRate !== undefined);
  const hasFinalHit = rows.some((row) => row.finalHitRate !== undefined);
  const hasHitRate = hasNaturalHit || hasFinalHit;
  const hasNaturalVol = rows.some((row) => row.naturalVolatility !== undefined);
  const hasFinalVol = rows.some((row) => row.finalVolatility !== undefined);
  const hasVolatility = hasNaturalVol || hasFinalVol;

  const effectiveMetric: SweepMetric =
    metric === "naturalRtp" && !hasNaturalRtp
      ? "finalRtp"
      : metric === "hitRate" && !hasHitRate
        ? hasNaturalRtp
          ? "naturalRtp"
          : "finalRtp"
        : metric === "volatility" && !hasVolatility
          ? hasNaturalRtp
            ? "naturalRtp"
            : "finalRtp"
          : metric === "featureEntry" && !featureContext.hasPlottableFeatureData
            ? hasNaturalRtp
              ? "naturalRtp"
              : "finalRtp"
            : metric;

  let canToggleSource = false;
  let effectiveSource: SweepMetricSource = "final";
  if (effectiveMetric === "naturalRtp") {
    effectiveSource = "natural";
  } else if (effectiveMetric === "hitRate") {
    canToggleSource = hasNaturalHit && hasFinalHit;
    effectiveSource =
      metricSource === "natural"
        ? hasNaturalHit
          ? "natural"
          : "final"
        : hasFinalHit
          ? "final"
          : "natural";
  } else if (effectiveMetric === "volatility") {
    canToggleSource = hasNaturalVol && hasFinalVol;
    effectiveSource =
      metricSource === "natural"
        ? hasNaturalVol
          ? "natural"
          : "final"
        : hasFinalVol
          ? "final"
          : "natural";
  } else if (effectiveMetric === "featureEntry") {
    canToggleSource =
      featureContext.hasNaturalFeatureRate &&
      featureContext.hasPlottableFinalFeatureRate;
    effectiveSource =
      metricSource === "natural"
        ? featureContext.hasNaturalFeatureRate
          ? "natural"
          : "final"
        : featureContext.hasPlottableFinalFeatureRate
          ? "final"
          : "natural";
  }

  const clampedInspected = Math.max(
    0,
    Math.min(inspectedIndex, Math.max(0, rows.length - 1)),
  );
  const runningPoint = rows.findIndex(
    ({ status }) =>
      status === "submitting" ||
      status === "running" ||
      status === "queued" ||
      status === "paused",
  );
  const nextPoint = rows.findIndex(({ status }) => status === "ready");
  const workPoint = runningPoint < 0 ? nextPoint : runningPoint;
  const displayedIndex =
    operation === "sweep" && followPoint && workPoint >= 0
      ? workPoint
      : clampedInspected;
  const searchedSeeds = rows.reduce(
    (sum, point) => sum + (point.cursor ?? 0),
    0,
  );

  const activeParameter = study?.sweep.parameter ?? selected ?? null;
  const activeParameterDraft = study?.sweep.source.value ?? revision.value;
  const activeModeLabel = activeParameter
    ? parameterModeScopeText(activeParameterDraft, activeParameter)
    : null;

  function invalidate() {
    if (study) setEditing(true);
    setIssue("");
  }

  const execute = useCallback(
    async (nextStudy: Study, reproduce = false) => {
      if (active.current) return;
      if (
        !reproduce &&
        (draft.pending.get() || draft.revision.get() !== nextStudy.sweep.source)
      ) {
        setIssue("The draft changed. Set up a new sweep.");
        return;
      }
      if (!reproduce) {
        const currentMode = effectiveModeId(
          draft.revision.get().value,
          draft.mode.get(),
        );
        if (
          nextStudy.sweep.parameter.modeId !== "game" &&
          nextStudy.sweep.parameter.modeId !== currentMode
        ) {
          setIssue("The active mode changed. Set up a new sweep.");
          return;
        }
      }
      if (
        nextStudy.sweep.payoutOnly &&
        (approvedRevision !== nextStudy.sweep.source ||
          draft.revision.get() !== nextStudy.sweep.source)
      ) {
        setIssue("Approve a payout-only sweep for the current draft.");
        return;
      }
      const request = new AbortController();
      active.current = request;
      const { signal } = request;
      // A result recovered later would replace this view and stop the sweep.
      if (selection && !selection.current) selection.select(null);
      setOperation(reproduce ? "reproduce" : "sweep");
      setRepeat(undefined);
      if (!reproduce) {
        requestInspectorTab("point");
        setFollowPoint(true);
      }
      setIssue("");
      setNotice("");
      const { sweep, id: studyId } = nextStudy;
      const centerPoint = sweep.points[sweep.centerIndex];
      if (!reproduce) {
        setStudy(nextStudy);
        setRows(
          sweep.points.map(({ value, valueLabel }) => ({
            value,
            valueLabel,
            status: "ready",
          })),
        );
        setInspectedIndex(sweep.centerIndex);
      }
      function publish(index: number, result: PointResult) {
        if (reproduce) setRepeat(result);
        else {
          setRows((previous) =>
            previous.map((row, i) => (i === index ? result : row)),
          );
        }
      }
      try {
        if (!centerPoint) throw new Error("The sweep is missing its center.");
        const [{ mathHash }, naturalSeed] = await Promise.all([
          resolveLines(centerPoint.authoring),
          deriveSweepNaturalSeed(studyId),
        ]);
        await requireGenerationOwner(owner, signal);
        const run = async (
          point: PreparedSweep["points"][number],
          index: number,
        ) => {
          try {
            const result = await runSweepPoint({
              owner,
              sweep,
              point,
              index,
              studyId,
              sourceMathHash: mathHash,
              naturalSeed,
              ...(savedGameId !== undefined ? { gameId: savedGameId } : {}),
              track,
              signal,
              publish: (result) => publish(index, result),
            });
            publish(index, result);
            const { id, inputDigest, resultDigest } = result;
            if (id && inputDigest && resultDigest)
              selection?.remember({ id, inputDigest, resultDigest });
            return result;
          } catch (error) {
            // Keep the last known job ID and cursor visible if status is unavailable.
            const failed = (row: PointResult): PointResult => ({
              ...row,
              status:
                row.status === "failed" || row.status === "cancelled"
                  ? row.status
                  : "unconfirmed",
              issue: row.issue ?? generationMessage(error),
            });
            if (reproduce)
              setRepeat((row) =>
                failed(
                  row ?? {
                    value: point.value,
                    valueLabel: point.valueLabel,
                    status: "ready",
                  },
                ),
              );
            else
              setRows((previous) =>
                previous.map((row, i) => (i === index ? failed(row) : row)),
              );
            throw error;
          }
        };
        if (reproduce) {
          if (signal.aborted) return;
          const replay = await run(centerPoint, sweep.centerIndex);
          if (!signal.aborted)
            setNotice(
              replay.inputDigest === center?.inputDigest &&
                replay.resultDigest === center?.resultDigest &&
                Boolean(replay.resultDigest)
                ? "Center reproduced. Both artifact digests match."
                : "Center reproduction did not match both artifact digests.",
            );
        } else {
          await runSweep(sweep.points, signal, run);
          setNotice(
            signal.aborted
              ? "Sweep cancelled. Started jobs remain in run history."
              : "Sweep finished.",
          );
        }
      } catch (error) {
        if (signal.aborted)
          setNotice(
            "Sweep stopped. Check run history for any submitted point.",
          );
        else setIssue(generationMessage(error));
      } finally {
        active.current = null;
        setOperation(null);
      }
    },
    [
      approvedRevision,
      center,
      draft,
      owner,
      requestInspectorTab,
      savedGameId,
      selection,
      track,
    ],
  );

  const adopt = useCallback(
    (point: PointResult, index: number) => {
      if (!study || busy || !point.resultDigest) return;
      setIssue("");
      try {
        adoptSweepPoint(draft, study.sweep, index, point.status);
        setNotice(
          `Adopted ${pointValueLabel(point)}. Use Undo to restore the draft.`,
        );
      } catch (error) {
        setIssue(generationMessage(error));
      }
    },
    [busy, draft, study],
  );

  const unit = metricUnit(effectiveMetric);
  const metricLabel = metricDisplayLabel(
    effectiveMetric,
    effectiveSource,
    naturalSourceKind,
    featureContext,
  );
  const plottedPoints = rows
    .map((point, index) => ({
      index,
      point,
      value: pointMetricValue(
        point,
        effectiveMetric,
        effectiveSource,
        featureContext,
      ),
    }))
    .filter(
      (entry): entry is { index: number; point: PointResult; value: number } =>
        entry.value !== undefined,
    );
  const targetRtp = rows.find(
    (point) => point.targetRtp !== undefined,
  )?.targetRtp;
  const referenceValue = center
    ? pointMetricValue(center, effectiveMetric, effectiveSource, featureContext)
    : undefined;
  const inspectedPoint = rows[displayedIndex];
  const inspectedMetricValue = inspectedPoint
    ? pointMetricValue(
        inspectedPoint,
        effectiveMetric,
        effectiveSource,
        featureContext,
      )
    : undefined;
  const ready = Boolean(
    selected && !pending && !busy && (!needsPayoutConsent || payoutApproved),
  );
  const prepared = useMemo(() => {
    if (!selected) return null;
    try {
      return {
        sweep: previewSweep(
          revision,
          selected,
          lower,
          upper,
          pointCount,
          budget,
        ),
      };
    } catch (error) {
      return { issue: generationMessage(error) };
    }
  }, [revision, selected, lower, upper, pointCount, budget]);
  const validPreview =
    prepared && "sweep" in prepared ? prepared.sweep : undefined;
  const canRun = ready && Boolean(validPreview);
  const reproduce = useCallback(() => {
    if (study && center?.resultDigest) void execute(study, true);
  }, [center?.resultDigest, execute, study]);
  const canReproduce = Boolean(center?.resultDigest);
  const reproduceDisabled =
    busy ||
    Boolean(
      study?.sweep.payoutOnly &&
      (!payoutApproved || study.sweep.source !== revision),
    );

  const modeChoices = useMemo(
    () => enabledModes(revision.value),
    [revision.value],
  );
  const advancedSettings = useMemo(
    () => (
      <div className="sweep-advanced-fields">
        {modeChoices.length > 1 && (
          <label>
            Mode
            <SelectField
              value={activeMode}
              disabled={busy}
              onChange={(event) => {
                draft.setMode(event.target.value);
              }}
            >
              {modeChoices.map((mode) => (
                <option key={mode.id} value={mode.id}>
                  {mode.label}
                </option>
              ))}
            </SelectField>
          </label>
        )}

        <label>
          Seeds per point
          <SelectField
            value={budget}
            disabled={busy}
            onChange={(event) => {
              setBudget(Number(event.target.value));
              if (study) setEditing(true);
              setIssue("");
            }}
          >
            {sweepBudgets.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </SelectField>
        </label>
      </div>
    ),
    [activeMode, budget, busy, draft, modeChoices, study],
  );
  const reproducingSeeds =
    operation === "reproduce" ? (repeat?.cursor ?? 0) : undefined;
  const progressSeeds = reproducingSeeds ?? searchedSeeds;
  const progressBudget =
    reproducingSeeds === undefined
      ? study?.sweep.seedCost
      : study?.sweep.settings.seedBudget;

  useEffect(() => {
    onInspectorStateChange?.({
      parameterLabel: study?.label ?? selected?.label ?? null,
      parameterFamily: activeParameter?.family ?? null,
      parameterKind: activeParameter?.kind ?? null,
      modeId: activeParameter?.modeId ?? null,
      modeLabel: activeModeLabel,
      willOverrideSection: activeParameter?.willOverrideSection ?? false,
      symbolId: activeParameter?.symbolId ?? null,
      currentLabel: activeParameter?.currentLabel ?? null,
      increment: activeParameter?.increment ?? null,
      unit: activeParameter?.unit ?? null,
      pointCount: study?.sweep.points.length ?? pointCount,
      budget: study?.sweep.settings.seedBudget ?? budget,
      rows,
      centerIndex,
      inspectedIndex: displayedIndex,
      inspection,
      settings: inspectorSettings && !phone ? advancedSettings : undefined,
      reproducingSeeds,
      metric: effectiveMetric,
      metricSource: effectiveSource,
      isMultiFeature: featureContext.isMultiFeature,
      hasFeatures: featureContext.hasFeatureData,
      studyId: study?.id,
      setupCost: validPreview?.seedCost,
      onReproduce: canReproduce ? reproduce : undefined,
      reproduceDisabled,
    });
  }, [
    onInspectorStateChange,
    displayedIndex,
    inspection,
    inspectorSettings,
    phone,
    advancedSettings,
    reproducingSeeds,
    validPreview?.seedCost,
    canReproduce,
    reproduce,
    reproduceDisabled,
    study,
    selected,
    activeParameter,
    activeModeLabel,
    pointCount,
    budget,
    rows,
    centerIndex,
    effectiveMetric,
    effectiveSource,
    featureContext.isMultiFeature,
    featureContext.hasFeatureData,
  ]);

  const run = useCallback(() => {
    if (
      !selected ||
      !canRun ||
      (form.current && !form.current.hidden && !form.current.reportValidity())
    )
      return;
    setIssue("");
    try {
      const sweep = prepareSweep(
        revision,
        selected,
        lower,
        upper,
        pointCount,
        budget,
        approvedRevision,
      );
      setEditing(false);
      void execute({
        id: newGenerationId(),
        sweep,
        label: sweep.parameter.label,
        lower,
        upper,
        editorMode: activeMode,
      });
    } catch (error) {
      setIssue(generationMessage(error));
    }
  }, [
    selected,
    canRun,
    revision,
    lower,
    upper,
    pointCount,
    budget,
    approvedRevision,
    execute,
    activeMode,
  ]);

  const cancel = useCallback(() => {
    active.current?.abort();
    setNotice("Stopping sweep…");
  }, []);

  const stale =
    study !== undefined && (pending || study.sweep.source !== revision);
  const canAdopt = Boolean(
    study &&
    inspectedPoint?.status === "succeeded" &&
    inspectedPoint.resultDigest &&
    displayedIndex !== centerIndex &&
    !stale,
  );
  const unavailableReason =
    inspectedPoint && pointUnavailableReason(inspectedPoint);

  const actions = useMemo(
    () => ({
      running: busy,
      primary: busy
        ? { label: "Cancel sweep", onClick: cancel }
        : study && inspectedPoint && !editing
          ? {
              label:
                displayedIndex === centerIndex
                  ? "Current value"
                  : "Adopt " + pointValueLabel(inspectedPoint),
              onClick: () => adopt(inspectedPoint, displayedIndex),
              disabled: !canAdopt,
            }
          : { label: "Run sweep", onClick: run, disabled: !canRun },
    }),
    [
      busy,
      cancel,
      study,
      inspectedPoint,
      editing,
      displayedIndex,
      centerIndex,
      adopt,
      canAdopt,
      run,
      canRun,
    ],
  );
  useAnalyzeViewActions(draft, "Parameter Sweep", actions);

  function selectPoint(index: number) {
    setFollowPoint(false);
    requestInspectorTab("point");
    setInspectedIndex(index);
  }

  function inspect(index: number) {
    selectPoint(index);
    openInspector();
  }

  const previewSampledNote = validPreview
    ? expectsSampledNatural(
        validPreview.source.value,
        validPreview.settings.enumerationLimit,
      )
    : false;

  const parameterSymbol = revision.value.symbols.find(
    ({ id }) => id === selected?.symbolId,
  );
  const nextSetupDiffers = Boolean(
    study &&
    (study.sweep.parameter.key !== selected?.key ||
      study.label !== selected?.label ||
      study.sweep.source !== revision ||
      study.editorMode !== activeMode ||
      study.lower !== lower ||
      study.upper !== upper ||
      study.sweep.requestedPointCount !== pointCount ||
      study.sweep.settings.seedBudget !== budget),
  );
  const showCapturedSetup =
    study && (phone || editing || nextSetupDiffers || busy);
  const hideForm = showCapturedSetup && !editing;
  const showSetupDetails = !study || editing;

  const additionalMetrics = [
    ["finalRtp", "Final RTP", false],
    ["volatility", "Volatility", !hasVolatility],
    ["featureEntry", "Feature entry", !featureContext.hasPlottableFeatureData],
    ["coverage", "Coverage", false],
  ] as const;

  const metricChoices = (
    <div className="sweep-chart-choices">
      <div className="ui-segments" role="group" aria-label="Sweep chart metric">
        {(
          [
            ["naturalRtp", "RTP", !hasNaturalRtp],
            ["hitRate", "Hit rate", !hasHitRate],
            [
              "largestWeight",
              "Weight",
              !rows.some((row) => row.largestWeight !== undefined),
            ],
          ] as const
        ).map(([key, label, unavailable]) => (
          <button
            key={key}
            type="button"
            aria-pressed={effectiveMetric === key}
            disabled={unavailable}
            onClick={() => setMetric(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <Popover.Root open={moreShown} onOpenChange={setMoreOpen}>
        <Popover.Trigger
          className={buttonClassName({ variant: "secondary" })}
          aria-label="More sweep metrics"
        >
          More
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className={menuClassName("studio-preview sweep-metric-menu")}
            aria-label="Additional sweep metrics"
            align="end"
            sideOffset={4}
          >
            {additionalMetrics.map(([key, label, unavailable]) => (
              <MenuItem
                type="button"
                key={key}
                aria-pressed={effectiveMetric === key}
                disabled={unavailable}
                onClick={() => {
                  setMetric(key);
                  setMoreOpen(false);
                }}
              >
                {label}
              </MenuItem>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );

  return (
    <section
      className={
        inspectorSettings ? "parameter-sweep sweep-stage" : "parameter-sweep"
      }
      aria-label="Parameter Sweep"
    >
      <div
        className={panelClassName({ className: "sweep-setup" })}
        data-tour="analyze-parameter-sweep"
      >
        {showCapturedSetup && (
          <div
            className="sweep-setup-summary"
            role="group"
            aria-label="Displayed sweep"
          >
            <div>
              <span className="ui-label">
                {editing || nextSetupDiffers ? "Displayed sweep" : "Sweep"}
              </span>
              <strong>
                {study.label},{" "}
                {setupBounds(study.sweep.parameter, study.lower, study.upper)}
              </strong>
              {(editing || nextSetupDiffers) && (
                <span className="ui-label">
                  {modeLabel(study.sweep.source.value, study.editorMode)} ·{" "}
                  {study.sweep.points.length} points ·{" "}
                  {study.sweep.settings.seedBudget.toLocaleString()} seeds per
                  point
                </span>
              )}
            </div>
            {!editing && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                Edit
              </Button>
            )}
          </div>
        )}
        {hideForm && nextSetupDiffers && (
          <div
            className="sweep-setup-summary sweep-next-setup"
            role="group"
            aria-label="Next sweep"
          >
            <div>
              <span className="ui-label">Next sweep</span>
              <strong>
                {selected
                  ? `${selected.label}, ${setupBounds(selected, lower, upper)}`
                  : "Choose a parameter"}
              </strong>
              <span className="ui-label">
                {modeLabel(revision.value, activeMode)} · {pointCount} points ·{" "}
                {budget.toLocaleString()} seeds per point
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={!canRun}
              onClick={run}
            >
              Run next sweep
            </Button>
          </div>
        )}
        <form
          ref={form}
          hidden={Boolean(hideForm)}
          aria-label={study && editing ? "Next sweep settings" : undefined}
          onSubmit={(event) => {
            event.preventDefault();
            run();
          }}
        >
          <fieldset disabled={busy} aria-label="Sweep settings">
            {study && editing && (
              <p className="ui-label sweep-next-setup">Next sweep settings</p>
            )}
            <div className="sweep-settings">
              <label className="sweep-parameter-field">
                <span className="sweep-parameter-label" aria-hidden="true">
                  Parameter
                </span>
                {parameterSymbol && (
                  <span className="sweep-parameter-glyph">
                    <SymbolGlyph symbol={parameterSymbol} />
                  </span>
                )}
                <SelectField
                  aria-label="Parameter"
                  value={selected ? target : ""}
                  onChange={(event) => {
                    const nextKey = event.target.value;
                    setTarget(nextKey);
                    const nextParam = parameters.find(
                      ({ key }) => key === nextKey,
                    );
                    if (nextParam) {
                      setLower(nextParam.defaultLower);
                      setUpper(nextParam.defaultUpper);
                    } else {
                      setLower("");
                      setUpper("");
                    }
                    invalidate();
                  }}
                >
                  <option value="">Choose a parameter</option>
                  {groupedParameters.map(({ family, label, items }) => (
                    <optgroup key={family} label={label}>
                      {items.map((item) => (
                        <option key={item.key} value={item.key}>
                          {item.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </SelectField>
              </label>
              <label>
                <span aria-hidden="true">from</span>
                <span className="sweep-bound">
                  <Field
                    aria-label={"Lower bound" + boundUnitSuffix(selected)}
                    inputMode={
                      selected?.inputKind === "integer" ? "numeric" : "decimal"
                    }
                    maxLength={21}
                    required
                    value={lower}
                    onChange={(event) => {
                      setLower(event.target.value);
                      invalidate();
                    }}
                  />
                  {selected?.unit === "×" && <span aria-hidden="true">×</span>}
                </span>
              </label>
              <label>
                <span aria-hidden="true">to</span>
                <span className="sweep-bound">
                  <Field
                    aria-label={"Upper bound" + boundUnitSuffix(selected)}
                    inputMode={
                      selected?.inputKind === "integer" ? "numeric" : "decimal"
                    }
                    maxLength={21}
                    required
                    value={upper}
                    onChange={(event) => {
                      setUpper(event.target.value);
                      invalidate();
                    }}
                  />
                  {selected?.unit === "×" && <span aria-hidden="true">×</span>}
                </span>
              </label>
              <div className="sweep-point-count">
                <span className="ui-label">Points</span>
                <div className="ui-segments" role="group" aria-label="Points">
                  {sweepPointCounts.map((count) => (
                    <button
                      key={count}
                      type="button"
                      aria-pressed={pointCount === count}
                      onClick={() => {
                        setPointCount(count);
                        invalidate();
                      }}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>
              {study && !editing && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!canRun}
                  onClick={run}
                >
                  Run again
                </Button>
              )}
            </div>
            {(showSetupDetails || needsPayoutConsent) && (
              <div className="sweep-advanced">
                {inspectorSettings ? (
                  phone ? (
                    <details className="sweep-more-settings">
                      <summary>
                        <strong>More settings</strong>
                        <small className="ui-label">
                          {modeLabel(revision.value, activeMode)} · {budget}{" "}
                          seeds a point
                        </small>
                      </summary>
                      {advancedSettings}
                    </details>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        requestInspectorTab("sweep");
                        openInspector();
                      }}
                    >
                      Sweep settings
                    </Button>
                  )
                ) : (
                  advancedSettings
                )}
                {selected?.willOverrideSection && (
                  <p className="experiment-scope-line">
                    <span className="experiment-scope-badge">
                      Sweeps {modeLabel(revision.value, selected.modeId)}{" "}
                      override only; Base stays unchanged
                    </span>
                  </p>
                )}
                {selected && (
                  <p className="analysis-hint">
                    Current {selected.currentLabel}
                    {selected.increment &&
                      ` · increment ${selected.unit === "×" ? `${selected.increment}×` : selected.increment}`}
                    {selected.min !== undefined && selected.max !== undefined
                      ? ` · bounds ${selected.min} to ${selected.max}`
                      : selected.min !== undefined
                        ? ` · min ${selected.min}`
                        : ""}
                    {selected.kind === "reel-stop-count" &&
                      ` · strip length ${selected.stripLength}`}
                    {selected.modeId === "game"
                      ? " · game-level setting"
                      : selected.modeId !== linesMode.id &&
                          !selected.willOverrideSection
                        ? ` · ${modeLabel(revision.value, selected.modeId)} override`
                        : ""}
                  </p>
                )}
                {needsPayoutConsent && (
                  <div className="experiment-consent">
                    <p>
                      Complete-round targets are applied. The sweep evaluates
                      payout targets only.
                    </p>
                    <label className="experiment-checkbox">
                      <input
                        type="checkbox"
                        checked={payoutApproved}
                        onChange={(event) => {
                          setApprovedRevision(
                            event.currentTarget.checked ? revision : undefined,
                          );
                          invalidate();
                        }}
                      />
                      <span>
                        Sweep payout targets only for this draft revision
                      </span>
                    </label>
                  </div>
                )}
                {study && editing && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setEditing(false)}
                  >
                    Done editing
                  </Button>
                )}
              </div>
            )}
          </fieldset>
        </form>
        {!hideForm && validPreview && (
          <div className="sweep-preview">
            <ol
              className="sweep-preview-points"
              role="list"
              aria-label="Sweep values"
            >
              {validPreview.points.map(({ valueLabel }, index) => (
                <li
                  key={valueLabel}
                  data-current={index === validPreview.centerIndex}
                >
                  <span>{valueLabel}</span>
                  {index === validPreview.centerIndex && <small>now</small>}
                </li>
              ))}
            </ol>
            {validPreview.deduplicated && (
              <p className="analysis-provisional-status">
                Requested {validPreview.requestedPointCount} points; bounds
                yield {validPreview.points.length} distinct values.
              </p>
            )}
            <p>
              Up to {validPreview.seedCost.toLocaleString()} search seeds across{" "}
              {validPreview.points.length} jobs.{" "}
              {previewSampledNote
                ? `Natural metrics use a ${sweepNaturalSampleRounds.toLocaleString()}-round shared-seed Common Random Numbers sample per completed point. `
                : `Exact enumeration is limited to ${validPreview.settings.enumerationLimit.toLocaleString()} possibilities per point; non-enumerated points use a ${sweepNaturalSampleRounds.toLocaleString()}-round shared-seed natural sample. `}
              Studio requests cancellation after two minutes per active point.
            </p>
          </div>
        )}
        {!hideForm && prepared && "issue" in prepared && prepared.issue && (
          <p role="alert">{prepared.issue}</p>
        )}
        {issue && <p role="alert">{issue}</p>}
        {notice && (
          <p
            role="status"
            className={
              notice === "Sweep finished." ? "sweep-sr-only" : "analysis-call"
            }
          >
            {notice}
          </p>
        )}
      </div>

      {!study && (
        <div
          className={panelClassName({
            className: "sweep-explanation sample-empty",
          })}
        >
          <h3 className="ui-heading">See what one setting does</h3>
          <p>
            Studio searches a small pool at each value with the same plan and
            seeds. Compare natural return, hit rate and volatility before
            adopting a value.
          </p>
        </div>
      )}
      {study && busy && (
        <div
          className={panelClassName({ className: "sweep-progress" })}
          role="status"
        >
          <progress
            aria-label="Sweep seeds searched"
            value={progressSeeds}
            max={progressBudget}
          />
          <div>
            <span>
              {progressSeeds.toLocaleString()} of{" "}
              {progressBudget?.toLocaleString()} seeds
            </span>
            <span>
              {reproducingSeeds !== undefined
                ? `Reproducing ${study.sweep.parameter.currentLabel}`
                : workPoint >= 0
                  ? `Point ${workPoint + 1} of ${rows.length}`
                  : "Finishing sweep"}
            </span>
          </div>
        </div>
      )}
      {study && (
        <section className="sweep-results" aria-label="Sweep results">
          {unavailableReason && !busy && (
            <p className="sweep-adoption-status ui-label" role="status">
              {unavailableReason}
            </p>
          )}
          <div className={panelClassName({ className: "sweep-chart-panel" })}>
            <PanelHeader className="sweep-chart-header">
              <h3 className="ui-heading">
                {metricLabel.replace(/ \((?:exact|sampled)\)$/u, "")} by value
              </h3>
              {metricChoices}
            </PanelHeader>
            <PanelBody>
              {canToggleSource && (
                <div
                  className="ui-segments"
                  role="group"
                  aria-label="Metric source"
                >
                  <button
                    type="button"
                    aria-pressed={effectiveSource === "natural"}
                    onClick={() => setMetricSource("natural")}
                  >
                    Natural
                  </button>
                  <button
                    type="button"
                    aria-pressed={effectiveSource === "final"}
                    onClick={() => setMetricSource("final")}
                  >
                    Final
                  </button>
                </div>
              )}
              <SweepChart
                label={metricLabel + " by value"}
                points={plottedPoints.map(({ index, point, value }) => ({
                  index,
                  label: pointValueLabel(point),
                  value,
                  halfWidth:
                    effectiveMetric === "naturalRtp"
                      ? (point.naturalRtpHalfWidth ?? 0)
                      : 0,
                }))}
                count={rows.length}
                selected={displayedIndex}
                center={centerIndex}
                target={
                  effectiveMetric === "naturalRtp" ||
                  effectiveMetric === "finalRtp"
                    ? targetRtp
                    : undefined
                }
                finalMatchesTarget={
                  targetRtp !== undefined &&
                  rows.every(({ rtpTargetDelta }) => rtpTargetDelta === 0)
                }
                unit={unit}
                onSelect={inspect}
              />
            </PanelBody>
          </div>

          {stale && (
            <p className="analysis-provisional-status" role="status">
              The draft changed. Run a new sweep to adopt another value.
            </p>
          )}

          <div className={panelClassName({ className: "sweep-point-rows" })}>
            <table aria-label="Sensitivity comparison">
              <thead>
                <tr>
                  <th scope="col">{study.label}</th>
                  <th scope="col">Natural RTP</th>
                  <th scope="col">Gap to target</th>
                  <th scope="col">Final RTP</th>
                  <th scope="col">Largest weight</th>
                  <th scope="col">
                    <span className="sweep-sr-only">Status</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((point, index) => {
                  const issueId = point.issue
                    ? `${pointIssueId}-${index}`
                    : undefined;
                  return (
                    <tr
                      key={index}
                      data-selected={index === displayedIndex}
                      onClick={() => inspect(index)}
                    >
                      <th scope="row">
                        <button
                          type="button"
                          aria-label={
                            pointLabel(index, rows.length, centerIndex) +
                            " " +
                            pointValueLabel(point)
                          }
                          aria-pressed={index === displayedIndex}
                          aria-describedby={issueId}
                          onClick={(event) => {
                            event.stopPropagation();
                            inspect(index);
                          }}
                        >
                          <span>
                            {pointValueLabel(point)}{" "}
                            {index === centerIndex && <Chip>current</Chip>}
                          </span>
                          <span className="sweep-phone-weight ui-label">
                            largest weight {percent(point.largestWeight)}
                          </span>
                        </button>
                        {point.issue && (
                          <p id={issueId} className="sweep-row-issue ui-label">
                            {point.issue}
                          </p>
                        )}
                      </th>
                      <td title={percent(point.naturalRtp)}>
                        {point.naturalRtp === undefined
                          ? "—"
                          : point.naturalRtp.toFixed(1) + "%"}
                      </td>
                      <td>
                        {point.naturalRtp !== undefined &&
                        targetRtp !== undefined
                          ? (point.naturalRtp - targetRtp)
                              .toFixed(1)
                              .replace("-", "−")
                          : "—"}
                      </td>
                      <td>
                        {point.assignedRtp === undefined
                          ? "—"
                          : point.assignedRtp.toFixed(2) + "%"}
                      </td>
                      <td>{percent(point.largestWeight)}</td>
                      <td>
                        <SweepPointStatus status={point.status} />
                        <span className="sweep-phone-arrow" aria-hidden="true">
                          <StrokeIcon>
                            <path d="m9 6 6 6-6 6" />
                          </StrokeIcon>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <details className={panelClassName({ className: "sweep-evidence" })}>
            <summary>Sweep evidence</summary>
            <PanelBody className="experiment-card">
              {!phone && !editing && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditing(true)}
                >
                  Edit setup
                </Button>
              )}
              {inspectedPoint && (
                <p className="analysis-call" aria-live="polite">
                  {pointLabel(displayedIndex, rows.length, centerIndex)} (
                  {pointValueLabel(inspectedPoint)}) · {metricLabel}{" "}
                  {formatMetricValue(inspectedMetricValue, unit)}
                  {referenceValue !== undefined &&
                  inspectedMetricValue !== undefined
                    ? " (" +
                      formatMetricDelta(
                        inspectedMetricValue - referenceValue,
                        unit,
                      ) +
                      " vs Center)"
                    : ""}
                </p>
              )}
              {rows.length > 1 && inspectedPoint && (
                <label className="sweep-point-slider">
                  Inspect sweep point
                  <input
                    type="range"
                    min={0}
                    max={rows.length - 1}
                    value={displayedIndex}
                    aria-valuetext={
                      pointLabel(displayedIndex, rows.length, centerIndex) +
                      " " +
                      pointValueLabel(inspectedPoint)
                    }
                    onChange={(event) =>
                      selectPoint(event.currentTarget.valueAsNumber)
                    }
                  />
                </label>
              )}
              <p>
                Study <code>{study.id}</code> · {study.label} ·{" "}
                {parameterModeScopeText(
                  study.sweep.source.value,
                  study.sweep.parameter,
                )}{" "}
                · {study.sweep.settings.seedBudget} seeds per point.
              </p>
              {study.sweep.payoutOnly && (
                <p>This study covers payout targets only.</p>
              )}
              {effectiveMetric === "featureEntry" &&
                featureContext.isMultiFeature && (
                  <p>
                    Natural shows sampled Any-feature entry. The inspector shows
                    individual Final feature entry rates.
                  </p>
                )}
              <ol className="experiment-points">
                {rows.map((point, index) => (
                  <Point
                    key={index}
                    point={point}
                    label={pointLabel(index, rows.length, centerIndex)}
                    selected={index === displayedIndex}
                    hasFeatures={featureContext.hasFeatureData}
                    isMultiFeature={featureContext.isMultiFeature}
                    onSelect={() => inspect(index)}
                  />
                ))}
                {repeat && (
                  <Point
                    point={repeat}
                    label="Center reproduction"
                    hasFeatures={featureContext.hasFeatureData}
                    isMultiFeature={featureContext.isMultiFeature}
                  />
                )}
              </ol>
            </PanelBody>
          </details>
        </section>
      )}
    </section>
  );
}
