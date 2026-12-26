import { Button } from "@slotbench/ui/button";
import { useEffect, useRef, useState } from "react";
import { compareGenerationDiversity, generationMessage } from "../runs/client";
import type { RefinementSource } from "../runs/client";
import { families, readDiversityComparison } from "../runs/diversity";
import type { FitPreferences } from "../runs/diversity";

type Comparison = ReturnType<typeof readDiversityComparison>;

const defaults: FitPreferences = {
  priorities: {
    symbols: 1,
    stacks: 1,
    multiline: 1,
    "losing-grids": 1,
    features: 1,
    patterns: 1,
    experiences: 1,
  },
  experienceMinima: {},
};

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const percent = (fraction: number) => `${format.format(fraction * 100)}%`;

export function DiversityPanel({
  runId,
  source,
  saved,
  busy,
  onSave,
}: {
  runId: string;
  source: RefinementSource;
  saved: FitPreferences | undefined;
  busy: boolean;
  onSave: (preferences: FitPreferences | null) => void;
}) {
  const [preferences, setPreferences] = useState(saved ?? defaults);
  const [comparison, setComparison] = useState<Comparison>();
  const [preview, setPreview] = useState<FitPreferences>();
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState("");
  const [experience, setExperience] = useState("");
  const [minimum, setMinimum] = useState("50");
  const request = useRef<AbortController>(null);
  const { owner, inputDigest, resultDigest, payout } = source;

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void compareGenerationDiversity(
      runId,
      { owner, inputDigest, resultDigest, payout },
      signal,
    )
      .then((data) => {
        if (!signal.aborted) setComparison(readDiversityComparison(data));
      })
      .catch((error: unknown) => {
        if (!signal.aborted) setIssue(generationMessage(error));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, [runId, owner, inputDigest, resultDigest, payout]);

  async function previewFit() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setLoading(true);
    setIssue("");
    setPreview(undefined);
    try {
      const comparison = readDiversityComparison(
        await compareGenerationDiversity(runId, source, signal, preferences),
      );
      if (!signal.aborted) {
        setComparison(comparison);
        setPreview(preferences);
      }
    } catch (error) {
      if (!signal.aborted) setIssue(generationMessage(error));
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  function edit(next: FitPreferences) {
    setPreferences(next);
    setPreview(undefined);
    setIssue("");
  }

  const points = /^\d{1,3}(\.\d{1,2})?$/u.test(minimum)
    ? Math.round(Number(minimum) * 100)
    : 0;
  const minima = Object.entries(preferences.experienceMinima);
  const blocked = loading || busy;
  const hasPreference = Object.values(preferences.priorities).some(
    (priority) => priority > 0,
  );
  const fitAvailable = comparison?.fitBlock === null;

  return (
    <section className="generation-diversity" aria-label="Natural composition">
      <h4>Natural composition</h4>
      {comparison && (
        <>
          <p>
            {comparison.matching} matching rounds from {comparison.attempted}{" "}
            independent natural draws
            {comparison.evaluatorUnclassified > 0 && (
              <>
                {" "}
                · {comparison.evaluatorUnclassified} did not settle within
                evaluator limits
              </>
            )}
            {comparison.ledgerTruncated > 0 && (
              <>
                {" "}
                · {comparison.ledgerTruncated} exceeded the replay ledger limit
              </>
            )}
            {comparison.unallocatable > 0 && (
              <>
                {" "}
                · {comparison.unallocatable} completed draws could not enter the
                pool
              </>
            )}
            . Frequencies are estimates within this payout.
          </p>
          {!comparison.matching && (
            <p>
              This sample has no observations for this payout. Its natural
              frequencies are unknown.
            </p>
          )}
          {!!comparison.matching && (
            <ComparisonRows
              comparison={comparison}
              showFit={preview !== undefined}
            />
          )}
          {comparison.fitBlock === "incomplete-reference" && (
            <p>
              Only completed draws appear in the comparison. Fitting needs all{" "}
              {comparison.attempted} draws to complete replay.
            </p>
          )}
          {comparison.fitBlock === "sparse-reference" && (
            <p>
              Fitting needs at least {comparison.minimumMatches} matching
              rounds. A small sample leaves a wide range of plausible
              frequencies.
            </p>
          )}
          {comparison.retainedTruncated > 0 && (
            <p>
              {comparison.retainedTruncated} retained rounds exceeded the
              comparison replay limit. Only experience fingerprints are
              comparable and fitting is unavailable.
            </p>
          )}
          {comparison.fitBlock === "no-automatic-mass" && (
            <p>
              All of this payout's weight is pinned. Leave unpinned share to
              fit.
            </p>
          )}
          <fieldset disabled={blocked || !fitAvailable}>
            <legend>Fit preferences</legend>
            <p>
              Higher priorities put more weight on closing those gaps. Zero
              skips a preference.
            </p>
            {Object.entries(families).map(([key, label]) => {
              const family = key as keyof typeof families;
              return (
                <label key={family}>
                  {label}
                  <select
                    value={preferences.priorities[family] ?? 0}
                    onChange={(event) =>
                      edit({
                        ...preferences,
                        priorities: {
                          ...preferences.priorities,
                          [family]: Number(event.currentTarget.value),
                        },
                      })
                    }
                  >
                    {[0, 1, 2, 3, 4, 5].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              );
            })}
          </fieldset>
          <fieldset disabled={blocked || !fitAvailable}>
            <legend>Mandatory experience minima</legend>
            <p>
              Every minimum must fit inside this payout after pattern pins and
              positive seed shares are reserved.
            </p>
            {minima.map(([id, points]) => {
              const item = comparison.experiences.find(
                (item) => item.id === id,
              );
              return (
                <div
                  className="studio-preview-actions generation-actions"
                  key={id}
                >
                  <span>
                    Experience at seed {item?.example ?? "unknown"} ·{" "}
                    {percent(points / 10_000)} minimum
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    wrap
                    aria-label={`Remove minimum for seed ${item?.example ?? "unknown"}`}
                    onClick={() =>
                      edit({
                        ...preferences,
                        experienceMinima: Object.fromEntries(
                          minima.filter(([key]) => key !== id),
                        ),
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              );
            })}
            <label>
              Experience
              <select
                value={experience}
                onChange={(event) => setExperience(event.currentTarget.value)}
              >
                <option value="">Choose an experience</option>
                {comparison.experiences.map(({ id, example, seeds }) => (
                  <option key={id} value={id}>
                    Seed {example} · {seeds} retained
                  </option>
                ))}
              </select>
            </label>
            <label>
              Minimum conditional share (%)
              <input
                value={minimum}
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                onChange={(event) => setMinimum(event.currentTarget.value)}
              />
            </label>
            <Button
              type="button"
              variant="secondary"
              wrap
              disabled={
                !experience ||
                !points ||
                points > 10_000 ||
                (minima.length >= 16 &&
                  preferences.experienceMinima[experience] === undefined)
              }
              onClick={() =>
                edit({
                  ...preferences,
                  experienceMinima: {
                    ...preferences.experienceMinima,
                    [experience]: points,
                  },
                })
              }
            >
              Set minimum
            </Button>
          </fieldset>
          <div className="studio-preview-actions generation-actions">
            <Button
              type="button"
              wrap
              disabled={blocked || !fitAvailable || !hasPreference}
              onClick={() => void previewFit()}
            >
              Preview fit
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={blocked || !preview}
              onClick={() => {
                if (preview) onSave(preview);
              }}
            >
              Save fit as new result
            </Button>
            {saved && (
              <Button
                type="button"
                variant="secondary"
                wrap
                disabled={blocked}
                onClick={() => onSave(null)}
              >
                Remove saved fit
              </Button>
            )}
          </div>
        </>
      )}
      {loading && (
        <p role="status">
          {comparison ? "Fitting composition…" : "Sampling natural rounds…"}
        </p>
      )}
      {issue && <p role="alert">{issue}</p>}
    </section>
  );
}

function ComparisonRows({
  comparison,
  showFit,
}: {
  comparison: Comparison;
  showFit: boolean;
}) {
  const { observed, current, fitted } = comparison.repeat;
  const diagnostics = showFit ? comparison.fitDiagnostics : null;
  const residual = (value: number) =>
    `${value >= 0.0005 ? "+" : ""}${format.format(value)} pp`;
  return (
    <>
      <p>
        Chance two independent rounds repeat the same experience · Natural{" "}
        {observed === null ? "unavailable" : percent(observed / 1_000_000)} ·
        Current {percent(current / 1_000_000)}
        {showFit && fitted !== null && (
          <> · Fitted {percent(fitted / 1_000_000)}</>
        )}
      </p>
      {showFit && (
        <p>
          The payout chance stays locked. Compare the current and fitted
          residuals to see the tradeoffs between preferences.
        </p>
      )}
      {diagnostics && (
        <p>
          {diagnostics.transfers} of {diagnostics.transferBudget} weight
          transfers used.{" "}
          {diagnostics.stop === "transfer-budget"
            ? "Work budget reached. Residuals may still improve."
            : "No improving transfer found."}
        </p>
      )}
      <div className="generation-diversity-results">
        {Object.entries(families).map(([key, label]) => {
          if (comparison.retainedTruncated > 0 && key !== "experiences")
            return null;
          const rows = comparison.rows.filter(({ family }) => key === family);
          return (
            <details
              key={key}
              open={key === "losing-grids" || key === "multiline"}
            >
              <summary>{label}</summary>
              {rows.length === 0 ? (
                <p>No occurrences in the reference or retained rounds.</p>
              ) : (
                <ul className="generation-details">
                  {rows.map((row) => {
                    const match = row.observed / comparison.matching;
                    const current = row.current / 1_000_000;
                    const fitted =
                      showFit && row.fitted !== null
                        ? row.fitted / 1_000_000
                        : null;
                    const gap = ((fitted ?? current) - match) * 100;
                    return (
                      <li key={row.label}>
                        <strong>
                          {/^[a-f0-9]{64}$/u.test(row.label)
                            ? row.label.slice(0, 12)
                            : row.label}
                        </strong>
                        <small>
                          Natural {percent(match)} ({row.observed}) · Current{" "}
                          {percent(current)}
                          {fitted !== null && <> · Fitted {percent(fitted)}</>}
                        </small>
                        {comparison.completed === comparison.attempted && (
                          <small>
                            Natural 95% interval{" "}
                            {naturalInterval(row.observed, comparison.matching)}
                          </small>
                        )}
                        <small>
                          Residual {residual((current - match) * 100)}
                          {fitted !== null && <> → {residual(gap)}</>}
                        </small>
                      </li>
                    );
                  })}
                </ul>
              )}
            </details>
          );
        })}
      </div>
    </>
  );
}

function naturalInterval(hits: number, rounds: number) {
  // Wilson score interval for one measured reference proportion.
  const proportion = hits / rounds;
  const z = 1.96;
  const zSquared = z * z;
  const center = proportion + zSquared / (2 * rounds);
  const variance =
    (proportion * (1 - proportion)) / rounds + zSquared / (4 * rounds ** 2);
  const radius = z * Math.sqrt(variance);
  const scale = 1 + zSquared / rounds;
  return `${percent(Math.max(0, (center - radius) / scale))}–${percent(Math.min(1, (center + radius) / scale))}`;
}
