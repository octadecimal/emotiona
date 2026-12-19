import { useEffect, useMemo, useRef, useState } from "react";
import {
  generationMessage,
  newGenerationId,
  requireGenerationOwner,
} from "../generation/client";
import { useGenerationSelection } from "../generation/selection";
import { resolveLines } from "../round-contract/resolution";
import { useStudioValue, type StudioDraft } from "../studio-preview/draft";
import { useStudioSavedGameId } from "../studio-preview/host";
import { useStageInspector } from "../studio-preview/inspector-slot";
import type { LinesDraft } from "../studio-preview/lines-draft";
import {
  effectiveModeId,
  enabledModes,
  linesMode,
  modeLabel,
} from "../studio-preview/mode-overrides";
import { SymbolGlyph } from "../studio-preview/symbol-glyph";
import { CheckpointLinePlot } from "./sampling-view";
import {
  adoptSweepPoint,
  hasAppliedRoundTargets,
  prepareSweep,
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
  | "coverage";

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

function deltaToneClass(delta: number | undefined): string | undefined {
  if (delta === undefined) return undefined;
  if (delta > 0) return "experiment-delta-pos";
  if (delta < 0) return "experiment-delta-neg";
  return "experiment-delta-zero";
}

function compactStatusLabel(status: PointResult["status"]): string {
  switch (status) {
    case "ready":
      return "Pending";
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
};

function InspectorDeltaRow({
  label,
  value,
  delta,
  unit,
  badge,
}: {
  label: string;
  value: string;
  delta?: number | undefined;
  unit?: "%" | "×";
  badge?: string | undefined;
}) {
  return (
    <div className="analysis-kv-row">
      <span>
        {label}
        {badge && <span className="experiment-source-badge">{badge}</span>}
      </span>
      <strong>
        {value}
        {delta !== undefined && unit && (
          <>
            {" "}
            <span className={deltaToneClass(delta)}>
              ({formatMetricDelta(delta, unit)})
            </span>
          </>
        )}
      </strong>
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
  if (!state) {
    return (
      <div className="analysis-inspector-body">
        <h2>Parameter Sweep</h2>
        <p>
          Choose a parameter across Paytable &amp; Win Rules, Weights &amp;
          Reels, Free Spins, Hold &amp; Spin, or Grid Effects and run a sweep to
          inspect how natural and final metrics respond across values.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onOpenCompare}
        >
          Back to comparison
        </button>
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
      <div className="analysis-inspector-body">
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
        <p>Preview and start the sweep to inspect each point.</p>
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
          <div className="analysis-kv-row">
            <span>Seeds per point</span>
            <strong>{state.budget.toLocaleString()}</strong>
          </div>
        </div>
        <p className="analysis-hint">
          Exploration only. The saved game and targets stay unchanged until you
          adopt a point.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onOpenCompare}
        >
          Back to comparison
        </button>
      </div>
    );
  }

  const label = pointLabel(
    state.inspectedIndex,
    state.rows.length,
    state.centerIndex,
  );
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

  return (
    <div className="analysis-inspector-body">
      <div className="analysis-key">
        {symbol && (
          <span className="analysis-symbol-icon analysis-symbol-icon-lg">
            <SymbolGlyph symbol={symbol} />
          </span>
        )}
        <h2>{pointValueLabel(inspected)}</h2>
      </div>
      <p>
        {label}
        {center ? ` · Relative to ${pointValueLabel(center)}` : ""}
      </p>
      {(familyName || state.modeLabel || state.willOverrideSection) && (
        <div className="experiment-inspector-tags">
          {familyName && (
            <span className="experiment-inspector-tag">{familyName}</span>
          )}
          {state.modeLabel && (
            <span className="experiment-inspector-tag">{state.modeLabel}</span>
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
          badge={inspected.naturalSource}
          value={naturalRtpText}
          delta={diff(inspected.naturalRtp, center?.naturalRtp)}
          unit="%"
        />
        <InspectorDeltaRow
          label="Final assigned RTP"
          value={percent(inspected.assignedRtp)}
          delta={diff(inspected.assignedRtp, center?.assignedRtp)}
          unit="%"
        />
        {(inspected.naturalHitRate !== undefined ||
          center?.naturalHitRate !== undefined) && (
          <InspectorDeltaRow
            label="Natural hit rate"
            badge={inspected.naturalSource}
            value={percent(inspected.naturalHitRate)}
            delta={diff(inspected.naturalHitRate, center?.naturalHitRate)}
            unit="%"
          />
        )}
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
            delta={diff(inspected.naturalVolatility, center?.naturalVolatility)}
            unit="×"
          />
        )}
        {(inspected.finalVolatility !== undefined ||
          center?.finalVolatility !== undefined) && (
          <InspectorDeltaRow
            label="Final volatility (SD)"
            value={wagerSd(inspected.finalVolatility)}
            delta={diff(inspected.finalVolatility, center?.finalVolatility)}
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
            {inspected.status === "ready" ? "Not started" : inspected.status}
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
      <p className="analysis-hint">
        Exploration only. The saved game and targets stay unchanged.
      </p>
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onOpenCompare}
      >
        Back to comparison
      </button>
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
  adopt,
}: {
  point: PointResult;
  label: string;
  selected?: boolean;
  hasFeatures: boolean;
  isMultiFeature: boolean;
  onSelect?: () => void;
  adopt?: () => void;
}) {
  return (
    <li className={selected ? "experiment-point-active" : undefined}>
      <div className="analysis-kv-row">
        <h3>
          {label} · {pointValueLabel(point)}
        </h3>
        {onSelect && (
          <button
            type="button"
            className={
              selected
                ? "studio-preview-soft analysis-small-btn"
                : "studio-preview-outline analysis-small-btn"
            }
            aria-pressed={selected}
            onClick={onSelect}
          >
            {selected ? "Inspecting" : "Inspect"}
          </button>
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
      {adopt && (
        <button
          type="button"
          className="studio-preview-outline"
          onClick={adopt}
        >
          Adopt {pointValueLabel(point)}
        </button>
      )}
    </li>
  );
}

type Study = {
  id: string;
  sweep: PreparedSweep;
  label: string;
};

export function ParameterSweep({
  draft,
  owner,
  onInspectorStateChange,
}: {
  draft: StudioDraft<LinesDraft>;
  owner: string;
  onInspectorStateChange?: (state: ParameterSweepInspectorState) => void;
}) {
  const { openInspector } = useStageInspector();
  const selection = useGenerationSelection();
  const savedGameId = useStudioSavedGameId();
  const revision = useStudioValue(draft.revision);
  const pending = useStudioValue(draft.pending);
  const storedMode = useStudioValue(draft.mode);
  const [target, setTarget] = useState("");
  const [lower, setLower] = useState("");
  const [upper, setUpper] = useState("");
  const [pointCount, setPointCount] = useState<number>(3);
  const [budget, setBudget] = useState(64);
  const [approvedRevision, setApprovedRevision] = useState<typeof revision>();
  const [preview, setPreview] = useState<PreparedSweep>();
  const [study, setStudy] = useState<Study>();
  const [rows, setRows] = useState<readonly PointResult[]>([]);
  const [inspectedIndex, setInspectedIndex] = useState(0);
  const [metric, setMetric] = useState<SweepMetric>("naturalRtp");
  const [metricSource, setMetricSource] =
    useState<SweepMetricSource>("natural");
  const [repeat, setRepeat] = useState<PointResult>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(
    () => draft.revision.subscribe(() => setApprovedRevision(undefined)),
    [draft],
  );

  const modes = enabledModes(revision.value);
  const activeMode = effectiveModeId(revision.value, storedMode);
  const parameters = useMemo(
    () => sweepParameters(revision.value, activeMode),
    [revision.value, activeMode],
  );
  const previousModeRef = useRef(activeMode);
  useEffect(() => {
    if (previousModeRef.current === activeMode) return;
    previousModeRef.current = activeMode;
    setPreview(undefined);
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

  const activeParameter = study?.sweep.parameter ?? selected ?? null;
  const activeParameterDraft = study?.sweep.source.value ?? revision.value;
  const activeModeLabel = activeParameter
    ? parameterModeScopeText(activeParameterDraft, activeParameter)
    : null;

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
      inspectedIndex: clampedInspected,
      metric: effectiveMetric,
      metricSource: effectiveSource,
      isMultiFeature: featureContext.isMultiFeature,
      hasFeatures: featureContext.hasFeatureData,
    });
  }, [
    onInspectorStateChange,
    study,
    selected,
    activeParameter,
    activeModeLabel,
    pointCount,
    budget,
    rows,
    centerIndex,
    clampedInspected,
    effectiveMetric,
    effectiveSource,
    featureContext.isMultiFeature,
    featureContext.hasFeatureData,
  ]);

  function invalidate() {
    setPreview(undefined);
    setIssue("");
  }

  async function execute(nextStudy: Study, reproduce = false) {
    if (active.current) return;
    if (
      !reproduce &&
      (draft.pending.get() || draft.revision.get() !== nextStudy.sweep.source)
    ) {
      setIssue("The draft changed. Preview a new sweep.");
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
        setIssue("The active mode changed. Preview a new sweep.");
        return;
      }
    }
    if (
      nextStudy.sweep.payoutOnly &&
      (approvedRevision !== nextStudy.sweep.source ||
        draft.revision.get() !== nextStudy.sweep.source)
    ) {
      setIssue(
        "Preview a payout-only sweep with consent for the current draft.",
      );
      return;
    }
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    setBusy(true);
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
      setRepeat(undefined);
    }
    function publish(index: number, result: PointResult) {
      if (reproduce) setRepeat(result);
      else
        setRows((previous) =>
          previous.map((row, i) => (i === index ? result : row)),
        );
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
            status: "unconfirmed",
            issue: generationMessage(error),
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
        setNotice("Sweep stopped. Check run history for any submitted point.");
      else setIssue(generationMessage(error));
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  function adopt(point: PointResult, index: number) {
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
  }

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
  const hasCiBand =
    effectiveMetric === "naturalRtp" &&
    plottedPoints.some(({ point }) => point.naturalRtpHalfWidth !== undefined);
  const referenceValue = center
    ? (pointMetricValue(
        center,
        effectiveMetric,
        effectiveSource,
        featureContext,
      ) ?? null)
    : null;
  const plottedCursor = Math.max(
    0,
    plottedPoints.findIndex((entry) => entry.index === clampedInspected),
  );
  const inspectedPoint = rows[clampedInspected];
  const inspectedMetricValue = inspectedPoint
    ? pointMetricValue(
        inspectedPoint,
        effectiveMetric,
        effectiveSource,
        featureContext,
      )
    : undefined;

  const previewSampledNote = preview
    ? expectsSampledNatural(
        preview.source.value,
        preview.settings.enumerationLimit,
      )
    : false;

  const tableHitSource: SweepMetricSource =
    effectiveMetric === "hitRate"
      ? effectiveSource
      : hasNaturalHit
        ? "natural"
        : "final";
  const tableVolSource: SweepMetricSource =
    effectiveMetric === "volatility"
      ? effectiveSource
      : hasNaturalVol
        ? "natural"
        : "final";
  const tableFeatureSource: SweepMetricSource =
    effectiveMetric === "featureEntry"
      ? effectiveSource
      : featureContext.hasNaturalFeatureRate
        ? "natural"
        : "final";

  return (
    <section className="experiment-stack" aria-label="Parameter Sweep">
      <div className="analysis-header">
        <h2 className="analysis-header-title">Parameter Sweep</h2>
        {selected && (
          <span className="analysis-run-tag">
            {selected.label} · {selected.currentLabel}
          </span>
        )}
      </div>
      <div
        className="studio-preview-card experiment-card"
        data-tour="analyze-parameter-sweep"
      >
        <p>
          Sweep one parameter across 3 to 9 values while keeping the target plan
          and seed stream fixed. Compare natural and final sensitivity metrics
          across points before adopting a value.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected || pending || busy) return;
            setIssue("");
            try {
              setPreview(
                prepareSweep(
                  revision,
                  selected,
                  lower,
                  upper,
                  pointCount,
                  budget,
                  approvedRevision,
                ),
              );
            } catch (error) {
              setPreview(undefined);
              setIssue(generationMessage(error));
            }
          }}
        >
          <fieldset disabled={busy}>
            <legend>Sweep settings</legend>
            <div className="experiment-form">
              {modes.length > 1 && (
                <label>
                  Mode
                  <select
                    value={activeMode}
                    onChange={(event) => {
                      draft.setMode(event.target.value);
                    }}
                  >
                    {modes.map((mode) => (
                      <option key={mode.id} value={mode.id}>
                        {mode.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Parameter
                <select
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
                </select>
              </label>
              <label>
                Lower bound{boundUnitSuffix(selected)}
                <input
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
              </label>
              <label>
                Upper bound{boundUnitSuffix(selected)}
                <input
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
              </label>
              <label>
                Points
                <select
                  value={pointCount}
                  onChange={(event) => {
                    setPointCount(Number(event.target.value));
                    invalidate();
                  }}
                >
                  {sweepPointCounts.map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Seeds per point
                <select
                  value={budget}
                  onChange={(event) => {
                    setBudget(Number(event.target.value));
                    invalidate();
                  }}
                >
                  {sweepBudgets.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {selected?.willOverrideSection && (
              <p className="experiment-scope-line">
                <span className="experiment-scope-badge">
                  Sweeps {modeLabel(revision.value, selected.modeId)} override
                  only; Base stays unchanged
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
                  Complete-round targets are applied. The sweep evaluates payout
                  targets only.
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
                  <span>Sweep payout targets only for this draft revision</span>
                </label>
              </div>
            )}
            <button
              type="submit"
              className="studio-preview-soft"
              disabled={
                !selected || pending || (needsPayoutConsent && !payoutApproved)
              }
            >
              Preview sweep
            </button>
          </fieldset>
        </form>
        {preview &&
          preview.source === revision &&
          (preview.parameter.modeId === "game" ||
            preview.parameter.modeId === activeMode) &&
          (!preview.payoutOnly || payoutApproved) && (
            <div className="studio-preview-line">
              <div className="analysis-formula">
                {preview.points.map(({ valueLabel }) => valueLabel).join(" · ")}
              </div>
              {preview.deduplicated && (
                <p className="analysis-provisional-status">
                  Requested {preview.requestedPointCount} points; bounds yield{" "}
                  {preview.points.length} distinct values.
                </p>
              )}
              <p>
                Up to {preview.seedCost.toLocaleString()} search seeds across{" "}
                {preview.points.length} jobs.{" "}
                {previewSampledNote
                  ? `Natural metrics use a ${sweepNaturalSampleRounds.toLocaleString()}-round shared-seed Common Random Numbers sample per completed point. `
                  : `Exact enumeration is limited to ${preview.settings.enumerationLimit.toLocaleString()} possibilities per point; non-enumerated points use a ${sweepNaturalSampleRounds.toLocaleString()}-round shared-seed natural sample. `}
                Studio requests cancellation after two minutes per active point.
              </p>
              <button
                type="button"
                className="studio-preview-primary"
                disabled={busy || pending}
                onClick={() =>
                  void execute({
                    id: newGenerationId(),
                    sweep: preview,
                    label: preview.parameter.label,
                  })
                }
              >
                Start sweep
              </button>
            </div>
          )}
        {busy && (
          <button
            type="button"
            className="studio-preview-outline"
            onClick={() => {
              active.current?.abort();
              setNotice("Stopping sweep…");
            }}
          >
            Cancel sweep
          </button>
        )}
        {issue && <p role="alert">{issue}</p>}
        {notice && (
          <p role="status" className="analysis-call">
            {notice}
          </p>
        )}
      </div>

      {study && (
        <section
          className="studio-preview-card experiment-card"
          aria-label="Sweep results"
        >
          <div className="analysis-toolbar">
            <h3>Sweep results</h3>
            <div className="experiment-metric-controls">
              <div
                className="analysis-metric-switch"
                role="group"
                aria-label="Sweep chart metric"
              >
                <button
                  type="button"
                  aria-pressed={effectiveMetric === "naturalRtp"}
                  disabled={!hasNaturalRtp}
                  onClick={() => setMetric("naturalRtp")}
                >
                  Natural RTP
                  {naturalSourceKind && (
                    <span className="experiment-source-badge">
                      {naturalSourceKind}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveMetric === "finalRtp"}
                  onClick={() => setMetric("finalRtp")}
                >
                  Final RTP
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveMetric === "hitRate"}
                  disabled={!hasHitRate}
                  onClick={() => setMetric("hitRate")}
                >
                  Hit Rate
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveMetric === "volatility"}
                  disabled={!hasVolatility}
                  onClick={() => setMetric("volatility")}
                >
                  Volatility (SD)
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveMetric === "featureEntry"}
                  disabled={!featureContext.hasPlottableFeatureData}
                  onClick={() => setMetric("featureEntry")}
                >
                  Feature Entry
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveMetric === "coverage"}
                  onClick={() => setMetric("coverage")}
                >
                  Coverage
                </button>
              </div>
              {canToggleSource && (
                <div
                  className="analysis-metric-switch"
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
            </div>
          </div>
          <p>
            Study <code>{study.id}</code> · {study.label} ·{" "}
            {parameterModeScopeText(
              study.sweep.source.value,
              study.sweep.parameter,
            )}{" "}
            · {study.sweep.settings.seedBudget} seeds per point.
          </p>
          {study.sweep.payoutOnly && (
            <p className="analysis-hint">
              This study covers payout targets only.
            </p>
          )}
          {study.sweep.source !== revision && (
            <p className="analysis-provisional-status">
              The draft changed. Preview a new sweep to adopt another value.
            </p>
          )}
          {effectiveMetric === "featureEntry" &&
            featureContext.isMultiFeature && (
              <p className="analysis-hint">
                Multiple features are active. Natural shows Any-feature entry
                (sampled) without summing marginal probabilities; individual
                Final feature entry rates appear separately in the inspector and
                point details.
              </p>
            )}

          {plottedPoints.length > 0 && (
            <div className="experiment-sweep-chart">
              <div className="analysis-deep-keys" aria-hidden="true">
                <span>
                  <i style={{ background: "#68e5ca" }} />
                  {metricLabel}
                </span>
                {hasCiBand && (
                  <span>
                    <i style={{ background: "#ab97f8" }} />
                    95% CI
                  </span>
                )}
                {referenceValue !== null && (
                  <span>
                    <i style={{ background: "#ffca81" }} />
                    Center {formatMetricValue(referenceValue, unit)}
                  </span>
                )}
              </div>
              <CheckpointLinePlot
                label={`${study.label} sweep ${metricLabel}`}
                points={plottedPoints.map(({ point, value }) => {
                  const halfWidth =
                    effectiveMetric === "naturalRtp"
                      ? point.naturalRtpHalfWidth
                      : undefined;
                  return {
                    label: pointValueLabel(point),
                    value,
                    ...(halfWidth !== undefined
                      ? { lower: value - halfWidth, upper: value + halfWidth }
                      : {}),
                  };
                })}
                reference={referenceValue}
                cursor={plottedCursor}
                onSelect={(plotIndex) => {
                  const hit = plottedPoints[plotIndex];
                  if (hit) {
                    setInspectedIndex(hit.index);
                    openInspector();
                  }
                }}
                traceKey={`${study.id}-${effectiveMetric}-${effectiveSource}-${plottedPoints.length}`}
              />
              <div className="analysis-scale" aria-hidden="true">
                <span>{unit === "×" ? "× wager" : "Percent"}</span>
                <span>{study.sweep.parameter.label}</span>
              </div>
              {rows.length > 1 && inspectedPoint && (
                <div className="analysis-chooser">
                  <div className="analysis-kv-row">
                    <span>Inspect parameter</span>
                    <strong>
                      {pointLabel(clampedInspected, rows.length, centerIndex)} ·{" "}
                      {pointValueLabel(inspectedPoint)}
                    </strong>
                  </div>
                  <input
                    aria-label="Inspect sweep point"
                    type="range"
                    min={0}
                    max={rows.length - 1}
                    value={clampedInspected}
                    aria-valuetext={`${pointLabel(clampedInspected, rows.length, centerIndex)} ${pointValueLabel(inspectedPoint)}`}
                    onChange={(event) =>
                      setInspectedIndex(event.currentTarget.valueAsNumber)
                    }
                  />
                </div>
              )}
              {inspectedPoint && (
                <div className="analysis-call" aria-live="polite">
                  <strong>
                    {pointLabel(clampedInspected, rows.length, centerIndex)} (
                    {pointValueLabel(inspectedPoint)})
                  </strong>{" "}
                  · {metricLabel}{" "}
                  {formatMetricValue(inspectedMetricValue, unit)}
                  {referenceValue !== null && inspectedMetricValue !== undefined
                    ? ` (${formatMetricDelta(inspectedMetricValue - referenceValue, unit)} vs Center)`
                    : ""}
                  .
                </div>
              )}
            </div>
          )}

          {rows.length > 0 && (
            <div className="experiment-table-scroll">
              <table
                className="experiment-sweep-table"
                aria-label="Sensitivity comparison"
              >
                <thead>
                  <tr>
                    <th scope="col">Point</th>
                    <th scope="col">Value</th>
                    <th scope="col">Natural RTP</th>
                    <th scope="col">Final RTP</th>
                    <th scope="col">Hit Rate</th>
                    <th scope="col">Volatility (SD)</th>
                    <th scope="col">Feature Entry</th>
                    <th scope="col">Coverage</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((point, index) => {
                    const rowLabel = pointLabel(
                      index,
                      rows.length,
                      centerIndex,
                    );
                    const isSelected = index === clampedInspected;
                    const rowHit = pointMetricValue(
                      point,
                      "hitRate",
                      tableHitSource,
                      featureContext,
                    );
                    const rowVol = pointMetricValue(
                      point,
                      "volatility",
                      tableVolSource,
                      featureContext,
                    );
                    const rowFeature = featureContext.hasPlottableFeatureData
                      ? pointMetricValue(
                          point,
                          "featureEntry",
                          tableFeatureSource,
                          featureContext,
                        )
                      : undefined;
                    return (
                      <tr
                        key={`${point.value}-${index}`}
                        className={
                          isSelected ? "experiment-table-row-active" : undefined
                        }
                        onClick={() => {
                          setInspectedIndex(index);
                          openInspector();
                        }}
                      >
                        <th scope="row">
                          <button
                            type="button"
                            className="experiment-table-point-btn"
                            aria-pressed={isSelected}
                            onClick={(event) => {
                              event.stopPropagation();
                              setInspectedIndex(index);
                              openInspector();
                            }}
                          >
                            {rowLabel}
                          </button>
                        </th>
                        <td>{pointValueLabel(point)}</td>
                        <td>
                          {point.naturalRtp === undefined
                            ? "—"
                            : point.naturalRtpHalfWidth !== undefined
                              ? `${percent(point.naturalRtp)} ± ${compactDecimal.format(point.naturalRtpHalfWidth)}`
                              : percent(point.naturalRtp)}
                        </td>
                        <td>{percent(point.assignedRtp)}</td>
                        <td>{percent(rowHit)}</td>
                        <td>{wagerSd(rowVol)}</td>
                        <td>{percent(rowFeature)}</td>
                        <td>{percent(point.coverage)}</td>
                        <td>{compactStatusLabel(point.status)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <ol className="experiment-points">
            {rows.map((point, index) => (
              <Point
                key={`${point.value}-${index}`}
                point={point}
                label={pointLabel(index, rows.length, centerIndex)}
                selected={index === clampedInspected}
                hasFeatures={featureContext.hasFeatureData}
                isMultiFeature={featureContext.isMultiFeature}
                onSelect={() => {
                  setInspectedIndex(index);
                  openInspector();
                }}
                {...(!busy &&
                  !pending &&
                  study.sweep.source === revision &&
                  point.status === "succeeded" &&
                  point.resultDigest &&
                  index !== study.sweep.centerIndex && {
                    adopt: () => adopt(point, index),
                  })}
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
          {center?.resultDigest && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={
                busy ||
                (study.sweep.payoutOnly &&
                  (!payoutApproved || study.sweep.source !== revision))
              }
              onClick={() => void execute(study, true)}
            >
              Reproduce center ({study.sweep.settings.seedBudget} seeds)
            </button>
          )}
        </section>
      )}
    </section>
  );
}
