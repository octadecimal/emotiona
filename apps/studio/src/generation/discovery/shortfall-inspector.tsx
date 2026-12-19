import { useState } from "react";
import { multiplier } from "../../model/live-mix-display";
import { payoutRange } from "../../runs/report";
import type { GenerationReport } from "../../runs/report";
import { pageSize, percent, vesselShade } from "./format";
import { Pages } from "./pool";

export function shortfallCount(report: GenerationReport): number {
  const seedDeficit = report.shortfalls.reduce(
    (sum, item) =>
      sum +
      Math.max(0, item.required.distinctSeeds - item.actual.distinctSeeds),
    0,
  );
  return seedDeficit > 0
    ? seedDeficit
    : report.shortfalls.length + report.missingKeys;
}

export function ShortfallCard({
  report,
  statusLabel,
  failureMessage,
  canExtend,
  canInspectWeights,
  onExtend,
  onInspectWeights,
  onViewDiscovery,
}: {
  report: GenerationReport | null;
  statusLabel: string;
  failureMessage?: string | null | undefined;
  canExtend: boolean;
  canInspectWeights: boolean;
  onExtend?: (() => void) | undefined;
  onInspectWeights?: (() => void) | undefined;
  onViewDiscovery: () => void;
}) {
  const [page, setPage] = useState(0);

  if (!report) {
    return (
      <section
        className="studio-preview-card generation-card generation-shortfall-card"
        aria-label="Search shortfall"
      >
        <div className="studio-preview-eyebrow">Search checkpoint</div>
        <h2>No search checkpoint yet</h2>
        <p>
          Start a search or select a saved result to inspect missing payouts,
          diversity shortfalls, and budget extensions.
        </p>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onViewDiscovery}
        >
          View discovery replay
        </button>
      </section>
    );
  }

  const missingBuckets = report.groups.flatMap((group, groupIndex) =>
    group.buckets
      .filter((item) => item.diversity.distinctSeeds === 0)
      .map((item) => ({
        payout: item.payout,
        probability: item.probability,
        shade: vesselShade(groupIndex),
      })),
  );
  const hasGap =
    report.missingKeys > 0 ||
    report.shortfalls.length > 0 ||
    Boolean(failureMessage);
  const singleExactShortfall =
    report.shortfalls.length === 1 &&
    report.shortfalls[0] &&
    report.shortfalls[0].scope === "exact" &&
    report.shortfalls[0].required.distinctSeeds >
      report.shortfalls[0].actual.distinctSeeds
      ? report.shortfalls[0]
      : null;
  const heading = !hasGap
    ? "All seed quotas filled"
    : singleExactShortfall
      ? `${(singleExactShortfall.required.distinctSeeds - singleExactShortfall.actual.distinctSeeds).toLocaleString()} more ${multiplier(singleExactShortfall.lower)} seeds needed`
      : report.shortfalls.length > 0
        ? `${report.shortfalls.length.toLocaleString()} diversity ${report.shortfalls.length === 1 ? "shortfall" : "shortfalls"} remaining`
        : report.missingKeys > 0
          ? `${report.missingKeys.toLocaleString()} missing ${report.missingKeys === 1 ? "payout" : "payouts"} remaining`
          : statusLabel;

  const pageCount = Math.ceil(report.shortfalls.length / pageSize);
  const safePage = Math.min(page, Math.max(0, pageCount - 1));
  const visibleShortfalls = report.shortfalls.slice(
    safePage * pageSize,
    (safePage + 1) * pageSize,
  );
  const reasonText = failureMessage
    ? failureMessage
    : hasGap
      ? "Required variety is still short. Increasing pattern weights cannot supply distinct outcomes; extend the search budget to retain more seeds."
      : "All required seed counts are met. Replay and mathematical verification stay pending until export.";

  return (
    <section
      className="studio-preview-card generation-card generation-shortfall-card"
      aria-label="Search shortfall"
    >
      <div className="studio-preview-eyebrow">Search checkpoint</div>
      <h2 className="generation-shortfall-title">{heading}</h2>
      <p>Preserve the current pool and search only for missing outcomes.</p>

      <div className="generation-shortfall-rows">
        <div className="generation-inspect-row">
          <span>Retained</span>
          <b>
            {report.retained.toLocaleString()} /{" "}
            {report.maxRetained.toLocaleString()}
          </b>
        </div>
        <div className="generation-inspect-row">
          <span>Seeds evaluated</span>
          <b>{report.searched.toLocaleString()}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Missing payouts</span>
          <b>{report.missingKeys.toLocaleString()}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Diversity shortfalls</span>
          <b>{report.shortfalls.length.toLocaleString()}</b>
        </div>
      </div>

      {visibleShortfalls.length > 0 && (
        <div className="generation-scope">
          <h3>Shortfall breakdown</h3>
          <p>
            Each payout range or exact payout tracks its own diversity quota.
          </p>
          <div className="generation-shortfall-bars">
            {visibleShortfalls.map(
              ({ scope, lower, upper, required, actual }, index) => {
                const seedReq = required.distinctSeeds;
                const seedAct = actual.distinctSeeds;
                const fillPct =
                  seedReq > 0
                    ? Math.min(100, (seedAct / seedReq) * 100)
                    : Math.min(
                        100,
                        (Math.max(
                          actual.grids,
                          actual.patterns,
                          actual.experiences,
                        ) /
                          Math.max(
                            1,
                            required.grids,
                            required.patterns,
                            required.experiences,
                          )) *
                          100,
                      );
                const groupIndex = report.groups.findIndex((group) =>
                  group.buckets.some(
                    (bucket) =>
                      bucket.payout >= lower && bucket.payout <= upper,
                  ),
                );
                const shade = vesselShade(groupIndex >= 0 ? groupIndex : index);
                const details = (
                  [
                    ["distinctSeeds", "seeds"],
                    ["grids", "grids"],
                    ["patterns", "patterns"],
                    ["experiences", "experiences"],
                  ] as const
                )
                  .filter(([key]) => actual[key] < required[key])
                  .map(
                    ([key, label]) =>
                      `${actual[key].toLocaleString()} / ${required[key].toLocaleString()} ${label}`,
                  )
                  .join(" · ");
                return (
                  <div
                    key={`${scope}-${lower}-${upper}`}
                    className="generation-shortfall-item"
                  >
                    <div className="generation-inspect-row">
                      <span>
                        {payoutRange(lower, upper)} ·{" "}
                        {scope === "whole-range" ? "whole range" : scope}
                      </span>
                      <b>{details}</b>
                    </div>
                    <div className="generation-mini" aria-hidden="true">
                      <i style={{ width: `${fillPct}%`, background: shade }} />
                    </div>
                  </div>
                );
              },
            )}
          </div>
          <Pages page={safePage} count={pageCount} onPage={setPage} />
        </div>
      )}

      {missingBuckets.length > 0 && (
        <div className="generation-scope">
          <h3>Uncovered payouts</h3>
          <p>These required payouts have no retained seeds yet.</p>
          <div className="generation-shortfall-bars">
            {missingBuckets
              .slice(0, pageSize)
              .map(({ payout, probability, shade }) => (
                <div
                  key={payout.toString()}
                  className="generation-shortfall-item"
                >
                  <div className="generation-inspect-row">
                    <span>
                      {multiplier(payout)} · {percent.format(probability)}%
                    </span>
                    <b>0 retained</b>
                  </div>
                  <div className="generation-mini" aria-hidden="true">
                    <i style={{ width: "0%", background: shade }} />
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      <div className="generation-reason">{reasonText}</div>

      <div className="generation-shortfall-actions">
        {hasGap && canExtend && onExtend ? (
          <button
            type="button"
            className="studio-preview-primary studio-preview-full"
            onClick={onExtend}
          >
            Continue targeted search
          </button>
        ) : !hasGap && canInspectWeights && onInspectWeights ? (
          <button
            type="button"
            className="studio-preview-primary studio-preview-full"
            onClick={onInspectWeights}
          >
            Review pool weights →
          </button>
        ) : null}
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={onViewDiscovery}
        >
          View discovery replay
        </button>
      </div>
    </section>
  );
}

export function ShortfallInspectorContent({
  report,
  statusLabel,
  hasGap,
  canInspectWeights,
  onInspectWeights,
  onViewDiscovery,
}: {
  report: GenerationReport | null;
  statusLabel: string;
  hasGap: boolean;
  canInspectWeights: boolean;
  onInspectWeights?: (() => void) | undefined;
  onViewDiscovery: () => void;
}) {
  if (!report) {
    return (
      <div className="generation-bucket-empty">
        <h3>Run status</h3>
        <p>Start a search or select a saved result to inspect run readiness.</p>
      </div>
    );
  }
  const stillNeeded = shortfallCount(report);
  return (
    <div className="generation-shortfall-inspector">
      <div className="generation-inspect-section">
        <div className="generation-inspect-row">
          <span>Search</span>
          <b>{statusLabel}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Retained</span>
          <b>{report.retained.toLocaleString()}</b>
        </div>
        <div className="generation-inspect-row">
          <span>Still needed</span>
          <b>{stillNeeded.toLocaleString()}</b>
        </div>
      </div>
      <div className="generation-scope">
        <h4>Export readiness</h4>
        <p className="generation-inspect-sub">
          {hasGap
            ? "Development only. A mandatory quota is incomplete."
            : "All required counts met. Replay and mathematical checks still pending."}
        </p>
        {canInspectWeights && onInspectWeights ? (
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={onInspectWeights}
          >
            Inspect weights
          </button>
        ) : (
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={onViewDiscovery}
          >
            Review discovery
          </button>
        )}
      </div>
    </div>
  );
}
