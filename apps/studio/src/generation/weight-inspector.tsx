import { useEffect, useRef, useState } from "react";
import { multiplier } from "../targets/live-mix-display";
import {
  generationMessage,
  generationRecord,
  invalidGeneration,
  readGenerationInput,
  readGenerationResult,
  refineGenerationWeights,
  requireGenerationOwner,
  saveGenerationDiversity,
} from "./client";
import { DiversityPanel } from "./diversity-panel";
import { readDiversityFits, verifyFittedMix } from "./diversity";
import type { FitPreferences } from "./diversity";
import { generationRunHash, jobReport } from "./report";
import type { GenerationReport } from "./report";
import { verifyGenerationArtifacts } from "./selection";
import type { SavedGenerationRun } from "./selection";
import {
  conditionalMix,
  exactPercent,
  readWeightPins,
  verifyPatternMix,
  weightPatterns,
} from "./weights";
import type { Pins } from "./weights";

const pageSize = 12;

function readDetails(
  report: GenerationReport,
  rawInput: unknown,
  rawResult: unknown,
) {
  const result = generationRecord(rawResult);
  const pins = readWeightPins(result.weightPins);
  const fits = readDiversityFits(result.diversityFits);
  const input = generationRecord(rawInput);
  if (
    JSON.stringify(pins) !== JSON.stringify(readWeightPins(input.weightPins)) ||
    JSON.stringify(fits) !==
      JSON.stringify(readDiversityFits(input.diversityFits))
  )
    invalidGeneration();
  const { buckets } = generationRecord(result.pool);
  if (!Array.isArray(buckets)) invalidGeneration();
  const known = new Map<unknown, unknown>(
    (buckets as unknown[]).map((value) => [
      generationRecord(value).payout,
      value,
    ]),
  );
  if (Object.keys(fits ?? {}).some((payout) => !known.has(payout)))
    invalidGeneration();
  return report.groups.map((group) => ({
    ...group,
    buckets: group.buckets.map((bucket) => {
      const raw = generationRecord(known.get(bucket.payout.toString()));
      const { numerator, denominator } = generationRecord(raw.probability);
      if (
        typeof numerator !== "string" ||
        !/^\d{1,5000}$/u.test(numerator) ||
        typeof denominator !== "string" ||
        !/^[1-9]\d{0,4999}$/u.test(denominator) ||
        !Array.isArray(raw.outcomes)
      )
        invalidGeneration();
      const outcomes: unknown[] = raw.outcomes;
      const savedPins = pins?.[bucket.payout.toString()];
      const fit = fits?.[bucket.payout.toString()];
      const fitted = fit
        ? verifyFittedMix(raw, outcomes, savedPins ?? {}, fit)
        : undefined;
      if (!fit && raw.seedShares !== undefined) invalidGeneration();
      return {
        ...bucket,
        numerator: BigInt(numerator),
        denominator: BigInt(denominator),
        seedMinimum:
          report.shortfalls.find(
            (gap) => gap.scope === "exact" && gap.lower === bucket.payout,
          )?.required.distinctSeeds ?? 0,
        patterns:
          fitted?.patterns ??
          (savedPins
            ? verifyPatternMix(raw, outcomes, savedPins)
            : weightPatterns(outcomes)),
        fittedPoints: fitted?.points,
        preferences: fit?.preferences,
        pins: savedPins ?? {},
      };
    }),
  }));
}

type Groups = ReturnType<typeof readDetails>;
type Payout = Groups[number]["buckets"][number];

export function WeightInspector({
  run,
  owner,
  onSaved,
}: {
  run: SavedGenerationRun;
  owner: string;
  onSaved: (run: SavedGenerationRun, report: GenerationReport) => void;
}) {
  const [loaded, setLoaded] = useState<
    { id: string; groups: Groups } | { id: string; error: string }
  >();
  const [groupId, setGroupId] = useState<string>();
  const [page, setPage] = useState(0);
  const [payout, setPayout] = useState<bigint>();
  const [showDetails, setShowDetails] = useState(false);
  const restoreFocus = useRef(false);
  const payoutButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void verifyGenerationArtifacts(run, owner, controller.signal)
      .then(({ report, input, result }) => {
        const groups = readDetails(report, input.data, result.data);
        if (!controller.signal.aborted) setLoaded({ id: run.id, groups });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setLoaded({ id: run.id, error: generationMessage(error) });
      });
    return () => controller.abort();
  }, [run, owner]);

  useEffect(() => {
    if (!showDetails && restoreFocus.current) {
      payoutButton.current?.focus();
      restoreFocus.current = false;
    }
  }, [showDetails]);

  if (loaded?.id !== run.id) return <p role="status">Loading exact payouts…</p>;
  if ("error" in loaded) return <p role="alert">{loaded.error}</p>;
  const group =
    loaded.groups.find(({ id }) => id === groupId) ?? loaded.groups[0];
  if (!group) return <p>No positive payouts were allocated.</p>;
  const selected = group.buckets.find((item) => item.payout === payout);

  return (
    <section
      className="generation-inspector"
      aria-label="Payout weight inspector"
    >
      {selected && showDetails ? (
        <PayoutWeights
          key={`${run.id}/${selected.payout}`}
          bucket={selected}
          run={run}
          owner={owner}
          onSaved={onSaved}
          back={() => {
            restoreFocus.current = true;
            setShowDetails(false);
          }}
        />
      ) : (
        <>
          <h3>Exact payouts</h3>
          {loaded.groups.length > 1 && (
            <label className="generation-seek">
              Payout range
              <select
                value={group.id}
                onChange={(event) => {
                  setGroupId(event.currentTarget.value);
                  setPage(0);
                  setPayout(undefined);
                }}
              >
                {loaded.groups.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ul className="generation-details">
            {group.buckets
              .slice(page * pageSize, (page + 1) * pageSize)
              .map((bucket) => (
                <li key={bucket.payout.toString()}>
                  <button
                    type="button"
                    ref={bucket.payout === payout ? payoutButton : undefined}
                    aria-current={bucket.payout === payout ? "true" : undefined}
                    onClick={() => {
                      setPayout(bucket.payout);
                      setShowDetails(true);
                    }}
                  >
                    {multiplier(bucket.payout)} payout
                  </button>{" "}
                  {exactPercent(bucket.numerator, bucket.denominator)} chance ·{" "}
                  {bucket.diversity.distinctSeeds} seeds
                </li>
              ))}
          </ul>
          <Pagination
            page={page}
            count={group.buckets.length}
            select={setPage}
          />
        </>
      )}
    </section>
  );
}

function Pagination({
  page,
  count,
  select,
}: {
  page: number;
  count: number;
  select: (page: number) => void;
}) {
  const pages = Math.ceil(count / pageSize);
  return (
    pages > 1 && (
      <div className="studio-preview-actions generation-actions">
        <button
          type="button"
          onClick={() => select(page - 1)}
          disabled={page === 0}
        >
          Previous
        </button>
        <span>
          {page + 1} / {pages}
        </span>
        <button
          type="button"
          onClick={() => select(page + 1)}
          disabled={page + 1 >= pages}
        >
          Next
        </button>
      </div>
    )
  );
}

function PayoutWeights({
  bucket,
  run,
  owner,
  onSaved,
  back,
}: {
  bucket: Payout;
  run: SavedGenerationRun;
  owner: string;
  onSaved: (run: SavedGenerationRun, report: GenerationReport) => void;
  back: () => void;
}) {
  const [draft, setDraft] = useState<Pins>(bucket.pins);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [compare, setCompare] = useState(false);
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);
  const mix = conditionalMix(bucket.patterns, draft);
  const dirty =
    Object.keys(draft).length !== Object.keys(bucket.pins).length ||
    Object.entries(draft).some(([id, points]) => bucket.pins[id] !== points);

  function change(id: string, points?: number) {
    setDraft((previous) => {
      const next = { ...previous };
      if (points === undefined) delete next[id];
      else next[id] = points;
      return next;
    });
    setIssue("");
  }

  const source = {
    owner,
    inputDigest: run.inputDigest,
    resultDigest: run.resultDigest,
    payout: bucket.payout.toString(),
  };

  async function save(preferences?: FitPreferences | null) {
    if (
      request.current ||
      mix.error ||
      (preferences === undefined ? !dirty : dirty)
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setBusy(true);
    setIssue("");
    try {
      const job =
        preferences === undefined
          ? await refineGenerationWeights(
              run.id,
              { ...source, pins: draft },
              signal,
            )
          : await saveGenerationDiversity(run.id, source, preferences, signal);
      const { id } = job;
      const [input, result] = await Promise.all([
        readGenerationInput(id, signal),
        readGenerationResult(id, signal),
      ]);
      const report = jobReport(
        result.data,
        job,
        generationRunHash(input.data, job),
      );
      readDetails(report, input.data, result.data);
      if (!job.expiresAt || report.sourceJob !== run.id) invalidGeneration();
      await requireGenerationOwner(owner, signal);
      if (!signal.aborted)
        onSaved(
          { id, inputDigest: input.digest, resultDigest: result.digest },
          report,
        );
    } catch (error) {
      if (!signal.aborted) setIssue(generationMessage(error));
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  const { distinctSeeds, grids, patterns, experiences } = bucket.diversity;
  return (
    <>
      <div className="studio-preview-actions generation-actions">
        <button type="button" disabled={busy} onClick={back}>
          Back to payouts
        </button>
      </div>
      <h3>{multiplier(bucket.payout)} payout</h3>
      <dl className="studio-mix-kpis generation-metrics">
        <div>
          <dt>Round chance</dt>
          <dd>{exactPercent(bucket.numerator, bucket.denominator)}</dd>
        </div>
        <div>
          <dt>RTP contribution</dt>
          <dd>
            {exactPercent(
              bucket.numerator * bucket.payout,
              bucket.denominator * 1_000_000n,
            )}
          </dd>
        </div>
      </dl>
      <p>
        {distinctSeeds} seeds · {grids} grids · {patterns} patterns ·{" "}
        {experiences} experiences
      </p>
      {Object.keys(bucket.pins).length > 0 && (
        <p>New searches and search extensions start with automatic weights.</p>
      )}
      {bucket.preferences && (
        <p>
          Natural fit saved. Saving pattern edits reruns the fit with those
          pins.
        </p>
      )}
      {bucket.seedMinimum > distinctSeeds && (
        <p>
          {distinctSeeds} / {bucket.seedMinimum} required seeds · Diversity
          shortfall
        </p>
      )}
      {bucket.patterns.length === 0 ? (
        <p>No retained seeds for this payout.</p>
      ) : (
        <>
          <h4>Pattern weights</h4>
          <ul className="generation-details generation-patterns">
            {bucket.patterns
              .slice(page * pageSize, (page + 1) * pageSize)
              .map((pattern, index) => {
                const label = `Pattern ${page * pageSize + index + 1}`;
                const pinned = draft[pattern.id];
                const automatic =
                  mix.automatic > 0
                    ? (Math.max(0, mix.remainder) * pattern.seeds) /
                      mix.automatic
                    : 0;
                const points =
                  pinned ??
                  (!dirty ? bucket.fittedPoints?.[pattern.id] : undefined) ??
                  automatic;
                return (
                  <li key={pattern.id}>
                    <strong>
                      {label} ·{" "}
                      {new Intl.NumberFormat(undefined, {
                        maximumFractionDigits: 4,
                      }).format(points / 100)}
                      %
                    </strong>
                    <small>
                      {pattern.seeds} seeds · {pattern.grids} grids ·{" "}
                      {pattern.experiences} experiences · Example seed{" "}
                      {pattern.example}
                    </small>
                    <div className="studio-preview-actions generation-actions">
                      <label>
                        <input
                          type="checkbox"
                          checked={pinned !== undefined}
                          disabled={busy}
                          onChange={(event) =>
                            change(
                              pattern.id,
                              event.currentTarget.checked
                                ? Math.max(1, Math.round(points))
                                : undefined,
                            )
                          }
                        />{" "}
                        Pin {label.toLowerCase()}
                      </label>
                      {pinned !== undefined && (
                        <label>
                          {label} share (%)
                          <input
                            type="number"
                            min="0.01"
                            max="100"
                            step="0.01"
                            value={pinned / 100}
                            disabled={busy}
                            onChange={(event) => {
                              const value = event.currentTarget.valueAsNumber;
                              change(
                                pattern.id,
                                Number.isFinite(value)
                                  ? Math.round(value * 100)
                                  : 0,
                              );
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </li>
                );
              })}
          </ul>
          <Pagination
            page={page}
            count={bucket.patterns.length}
            select={setPage}
          />
          {mix.error && <p role="alert">{mix.error}</p>}
          <div className="studio-preview-actions generation-actions">
            <button
              type="button"
              disabled={busy || !Object.keys(draft).length}
              onClick={() => {
                setDraft({});
                setIssue("");
              }}
            >
              Reset to automatic
            </button>
            <button
              type="button"
              disabled={busy || !dirty || !!mix.error}
              onClick={() => void save()}
            >
              {busy ? "Saving…" : "Save as new result"}
            </button>
          </div>
          <div className="studio-preview-actions generation-actions">
            <button
              type="button"
              aria-expanded={compare && !dirty}
              disabled={busy || dirty}
              onClick={() => setCompare((open) => !open)}
            >
              {compare && !dirty
                ? "Hide natural comparison"
                : "Compare with natural rounds"}
            </button>
          </div>
          {compare && !dirty && (
            <DiversityPanel
              runId={run.id}
              source={source}
              saved={bucket.preferences}
              busy={busy}
              onSave={(preferences) => void save(preferences)}
            />
          )}
          {issue && <p role="alert">{issue}</p>}
        </>
      )}
    </>
  );
}
