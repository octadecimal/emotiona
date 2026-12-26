import { Panel, panelClassName } from "@slotbench/ui/panel";
import { Chip } from "@slotbench/ui/chip";
import { Button } from "@slotbench/ui/button";
import { useId } from "react";
import {
  resolveActiveTargets,
  withActiveTargets,
} from "../model/active-targets";
import type { StudioDraft } from "../model/draft";
import type { TargetRequest } from "../model/round-target-intent";
import { useDisplayFormatters } from "../preferences/format";
import {
  decimalText,
  featureContributionSummary,
} from "../model/live-mix-display";
import { sameValue } from "../model/live-mix";
import { activeWagerMode } from "../model/wager-modes";
import type { LinesDraft } from "../model/lines-draft";
import type { AllocationFraction } from "../round-contract/allocation-fraction";
import { lessThan } from "../round-contract/allocation-fraction";
import { StrokeIcon } from "../stage-kit/icons";
import "./feature-contributions.css";

export function isFeatureMixRequest(request: TargetRequest) {
  return (
    request.constraints.length > 0 &&
    request.constraints.every(
      (constraint) =>
        !constraint.scope &&
        constraint.relation === "=" &&
        (constraint.metric === "visits" || constraint.metric === "bonus"),
    )
  );
}

export function clearFeatureTarget(draft: StudioDraft<LinesDraft>) {
  draft.edit("Clear feature contribution", (value) => {
    const { roundTargets, ...mix } = resolveActiveTargets(value).mix;
    const remaining = (roundTargets ?? []).filter(
      (request) => !isFeatureMixRequest(request),
    );
    if (remaining.length === (roundTargets?.length ?? 0)) return value;
    return withActiveTargets(value, {
      ...mix,
      ...(remaining.length ? { roundTargets: remaining } : {}),
    });
  });
}

export function targetFeatures(value: LinesDraft) {
  const wager = activeWagerMode(value);
  const configs = [
    { name: "Free Spins", config: value.freeSpins },
    { name: "Hold & Spin", config: value.holdSpin },
  ];
  return configs.flatMap(({ name, config }) => {
    if (!config) return [];
    if (wager?.kind === "buy-bonus") {
      return wager.featureModeId === config.modeId
        ? [{ name, entry: "Starts with a feature purchase" }]
        : [];
    }
    const threshold =
      wager?.kind === "ante-bet"
        ? (wager.triggerOverrides?.[config.modeId] ?? config.entryThreshold)
        : config.entryThreshold;
    const symbol =
      value.symbols.find(({ id }) => id === config.symbolId)?.name ??
      config.symbolId;
    return [{ name, entry: `Starts on ${threshold}+ ${symbol}` }];
  });
}

export function featureTargetName(features: ReturnType<typeof targetFeatures>) {
  return features.length > 1
    ? "All features"
    : (features[0]?.name ?? "Features");
}

export function contributionColor(feature: boolean) {
  return feature ? "var(--color-bucket-5)" : "var(--color-muted)";
}

type Summary = ReturnType<typeof featureContributionSummary>;

/** Why a feature target cannot hold, for this panel and the Targets stage mark. */
export function featureTargetProblems(
  features: ReturnType<typeof targetFeatures>,
  summary: Summary,
  total: AllocationFraction | null,
) {
  return {
    over: total !== null && lessThan(total, summary.freeSpins),
    orphan: features.length === 0 && summary.targeted,
  };
}

export function FeatureContributions({
  features,
  summary,
  previous,
  total,
  formatPercent,
  selected,
  onSelect,
  onAddFeature,
  canAddFeature,
  onClearFeature,
  disabled,
}: {
  features: ReturnType<typeof targetFeatures>;
  summary: Summary;
  previous: Summary;
  total: AllocationFraction | null;
  formatPercent: (value: AllocationFraction | null) => string;
  selected: string | null;
  onSelect: (id: "base" | "feature") => void;
  onAddFeature: () => void;
  canAddFeature: boolean;
  onClearFeature: () => void;
  disabled: boolean;
}) {
  const title = useId();
  const { formatFractionPercent } = useDisplayFormatters();
  const vital = (value: AllocationFraction | null) =>
    formatFractionPercent(value, {
      standardDigits: 2,
      trimStandardTrailingZeros: false,
    });
  const name = featureTargetName(features);
  const noFeatures = features.length === 0;
  const bonus = summary.freeSpins;
  const share = summary.shareSet ? bonus : null;
  const { over, orphan } = featureTargetProblems(features, summary, total);
  const taken = summary.shareSet && bonus.numerator > 0n;
  const width = (part: AllocationFraction | null) =>
    total && total.numerator > 0n && part
      ? Math.min(
          100,
          Number(
            (part.numerator * total.denominator * 10_000n) /
              (part.denominator * total.numerator),
          ) / 100,
        )
      : 0;
  const entry = summary.frequency
    ? `1 in ${Number(summary.frequency.toFixed(2))}`
    : undefined;
  const award = summary.meanAward
    ? `${decimalText(summary.meanAward)}×`
    : undefined;
  // Over the limit, without its feature or without features, other messages show.
  const note =
    noFeatures || over || !total
      ? undefined
      : !summary.shareSet
        ? `No ${features.length > 1 ? "feature" : name} share target yet, so all ${decimalText(total, 100n)} points count as base game.`
        : bonus.numerator === 0n
          ? `${name} ${features.length > 1 ? "are" : "is"} set to 0 points, so the base game takes all ${decimalText(total, 100n)}.`
          : "The base game takes what the feature target leaves.";
  const rows = [
    {
      id: "base" as const,
      name: "Base game",
      value: summary.base,
      entry: "Every round",
      award: "—",
      moved:
        previous.base &&
        summary.base &&
        !sameValue(summary.base, previous.base),
      detail: noFeatures
        ? "Every paid round"
        : over
          ? "No RTP left"
          : "Takes what is left",
    },
    ...(!noFeatures || summary.targeted
      ? [
          {
            id: "feature" as const,
            name,
            value: share,
            entry: entry
              ? `${entry} rounds`
              : summary.targeted
                ? "Targeted"
                : "No target",
            award: award ?? "—",
            moved: false,
            detail: entry
              ? `${entry} rounds${award ? ` · ${award} average` : ""}`
              : summary.targeted
                ? "Targeted"
                : "No target",
          },
        ]
      : []),
  ];

  return (
    <>
      <dl
        className={panelClassName({
          className: "studio-payout-vitals studio-feature-vitals",
        })}
        aria-label="Feature contribution totals"
      >
        {[
          ["Overall RTP", vital(total), total && `target ${vital(total)}`],
          [
            name,
            vital(share),
            noFeatures
              ? "none in this game"
              : summary.shareSet
                ? "with retriggers"
                : summary.visits
                  ? "no share set"
                  : "no target yet",
          ],
          [
            "Base game",
            vital(summary.base),
            over
              ? "no RTP left"
              : taken
                ? "takes what is left"
                : "takes all of it",
          ],
          [
            "Feature entry",
            entry ?? "—",
            award
              ? `${award} average award`
              : summary.visits
                ? "entry target only"
                : noFeatures
                  ? "no features"
                  : summary.targeted
                    ? "no entry target"
                    : "no target yet",
          ],
        ].map(([label, value, note]) => (
          <div key={String(label)}>
            <dt className="ui-label">{label}</dt>
            <dd className="ui-figure">{value}</dd>
            {note && <span className="ui-label">{note}</span>}
          </div>
        ))}
      </dl>
      <Panel
        className="studio-feature-panel"
        aria-labelledby={title}
        data-tour="targets-features-card"
      >
        <div className="studio-payout-panel-head">
          <h2 className="ui-heading" id={title}>
            Feature contributions
          </h2>
          {total && !over && !orphan && (
            <Chip className="studio-payout-status">
              <StrokeIcon size={14}>
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </StrokeIcon>
              Adds up to {formatPercent(total)}
            </Chip>
          )}
        </div>
        {over && (
          <p className="studio-mix-feedback bad" role="status">
            {name} takes {decimalText(bonus, 100n)} of{" "}
            {decimalText(total, 100n)} RTP points. Lower the feature target or
            raise the overall RTP.
          </p>
        )}
        {orphan && (
          <div className="studio-feature-orphan">
            <p className="studio-mix-feedback bad" role="status">
              This game has no features. Add a feature to check the saved
              target, or clear it here.
            </p>
            {canAddFeature && (
              <Button
                type="button"
                variant="secondary"
                disabled={disabled}
                onClick={onAddFeature}
              >
                Add a feature
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={onClearFeature}
            >
              Clear feature target
            </Button>
          </div>
        )}
        <div className="studio-payout-bars">
          <div className="studio-payout-bar">
            <span className="ui-label">Share of RTP</span>
            <ul aria-label="RTP contribution by mode">
              {rows.map(({ id, name: label, value }) =>
                value && value.numerator > 0n ? (
                  <li
                    key={id}
                    style={{
                      flexGrow: width(value),
                      backgroundColor: contributionColor(id === "feature"),
                    }}
                    title={`${label} · ${formatPercent(value)}`}
                    aria-label={`${label} · ${formatPercent(value)}`}
                  />
                ) : null,
              )}
            </ul>
            <strong>{formatPercent(total)}</strong>
          </div>
          {note && <p className="ui-label studio-payout-bar-note">{note}</p>}
        </div>
        <div
          className="studio-feature-row studio-feature-row-labels ui-label"
          aria-hidden="true"
        >
          <span>Earned by</span>
          <span>RTP</span>
          <span />
          <span>Entry</span>
          <span>Avg award</span>
        </div>
        {rows.map(
          ({
            id,
            name: label,
            value,
            entry: cadence,
            award: average,
            detail,
            moved,
          }) => (
            <button
              type="button"
              className="studio-feature-row"
              key={id}
              data-tour={id === "feature" ? "targets-feature-row" : undefined}
              aria-pressed={selected === id}
              onClick={() => onSelect(id)}
            >
              <span className="studio-feature-name">
                <i
                  aria-hidden="true"
                  style={{
                    backgroundColor: contributionColor(id === "feature"),
                  }}
                />
                <span>
                  {label}
                  <small className="ui-label studio-feature-details">
                    {detail}
                  </small>
                </span>
              </span>
              <strong className={moved ? "studio-mix-moved" : undefined}>
                {decimalText(value, 100n)}
                {value && <span className="studio-feature-percent">%</span>}
              </strong>
              <span className="studio-feature-mini" aria-hidden="true">
                <i
                  style={{
                    width: `${width(value)}%`,
                    backgroundColor: contributionColor(id === "feature"),
                  }}
                />
              </span>
              <span className="studio-feature-entry">{cadence}</span>
              <span className="studio-feature-average">{average}</span>
              <StrokeIcon size={14} className="studio-feature-chevron">
                <path d="M9 6l6 6-6 6" />
              </StrokeIcon>
            </button>
          ),
        )}
        {features.length > 1 && (
          <ul className="studio-feature-list">
            {features.map(({ name: label, entry: cadence }) => (
              <li key={label}>
                <span>{label}</span>
                <span>{cadence}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {noFeatures && !summary.targeted && (
        <Panel className="studio-feature-empty">
          <div className="studio-feature-empty-icon">
            <StrokeIcon size={20}>
              <path d="M12 3v18M3 12h18M6 6l12 12M18 6 6 18" />
            </StrokeIcon>
          </div>
          <h2 className="ui-heading">This game has no features</h2>
          <p>
            The base game earns the whole {formatPercent(total)}. Add Free Spins
            or Hold &amp; Spin to share the return between modes.
          </p>
          {canAddFeature && (
            <Button type="button" variant="secondary" onClick={onAddFeature}>
              Add a feature
            </Button>
          )}
        </Panel>
      )}
    </>
  );
}
