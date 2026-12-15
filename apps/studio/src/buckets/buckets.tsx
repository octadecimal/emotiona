import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent, ReactNode, Ref } from "react";
import { createPortal } from "react-dom";
import { PAYOUTS } from "../targets/service";
import type { Run, RunSpec, Swap, SwapResult } from "../targets/service";
import { bucketLabels } from "../targets/targets-sheet";
import { points, share, shareLabel } from "../overview/format";
import { useRetryReady } from "../symbols/editor/retry-calculation";
import "./buckets.css";

const count = new Intl.NumberFormat("en-US");
const pageSize = 20;
const filters = ["All", "Retained", "Discarded"] as const;

export interface BucketView {
  readonly bucket: number;
  readonly filter: (typeof filters)[number];
  readonly page: number;
  readonly query: string;
  readonly found?: number | undefined;
  readonly retainedSeed?: number | undefined;
  readonly replacementSeed?: number | undefined;
  readonly inspected?: number | undefined;
}

export const initialBucketView: BucketView = {
  bucket: 0,
  filter: "All",
  page: 0,
  query: "",
};

export function selectBucket(view: BucketView, bucket: number): BucketView {
  return view.bucket === bucket
    ? view
    : {
        ...view,
        bucket,
        page: 0,
        found: undefined,
        retainedSeed: undefined,
        replacementSeed: undefined,
        inspected: undefined,
      };
}

interface BucketData {
  readonly seed: number;
  readonly budget: number;
  readonly drawBuckets: ArrayLike<number>;
  readonly shuffledSeeds: Iterable<number>;
  readonly candidates: {
    readonly count: number;
    readonly counts: readonly number[];
  };
  readonly retained: {
    readonly count: number;
    readonly counts: readonly number[];
  };
  readonly quotas: readonly number[];
  readonly labels: readonly string[];
  readonly payouts: readonly number[];
}

interface InspectorProps {
  readonly data: BucketData;
  readonly exact?: boolean;
  readonly renderInspection?: (seed: number, retained: boolean) => ReactNode;
  readonly retryAfter?: (failure: unknown) => number | null;
  readonly swaps: readonly Swap[];
  readonly edit: SwapResult | undefined;
  readonly view: BucketView;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly guidedSeed?: number | undefined;
  readonly guidedSwap?: { readonly controls: HTMLElement | null };
  readonly readOnly?: boolean;
  readonly onChange: (change: (view: BucketView) => BucketView) => void;
  readonly onReplay: (draw: number) => void;
  readonly requestSwaps: (
    swaps: readonly Swap[],
    signal: AbortSignal,
  ) => Promise<SwapResult>;
  readonly onSwaps: (swaps: readonly Swap[], result: SwapResult) => void;
}

export function Buckets({
  spec,
  original,
  ...props
}: Omit<
  InspectorProps,
  "data" | "exact" | "renderInspection" | "retryAfter"
> & {
  readonly spec: RunSpec;
  readonly original: Run;
}) {
  return (
    <BucketInspector
      {...props}
      data={{
        seed: spec.seed,
        budget: spec.budget,
        drawBuckets: original.drawBuckets,
        shuffledSeeds: original.shuffledSeeds,
        candidates: original.candidates,
        retained: original.retained,
        quotas: original.plan.quotas,
        labels: bucketLabels,
        payouts: PAYOUTS,
      }}
    />
  );
}

export function BucketSwapPractice({
  spec,
  original,
  headingRef,
  controls,
  requestSwaps,
}: Pick<InspectorProps, "headingRef" | "requestSwaps"> & {
  readonly spec: RunSpec;
  readonly original: Run;
  readonly controls: HTMLElement | null;
}) {
  const [view, setView] = useState<BucketView>({
    ...initialBucketView,
    bucket: 8,
    retainedSeed: 50_430,
    replacementSeed: 256_902,
  });
  const [practice, setPractice] = useState<{
    readonly swaps: readonly Swap[];
    readonly edit?: SwapResult;
  }>({ swaps: [] });

  return (
    <Buckets
      spec={spec}
      original={original}
      headingRef={headingRef}
      swaps={practice.swaps}
      edit={practice.edit}
      view={view}
      guidedSwap={{ controls }}
      requestSwaps={requestSwaps}
      onSwaps={(swaps, edit) => setPractice({ swaps, edit })}
      onChange={setView}
      onReplay={() => {}}
    />
  );
}

export function BucketInspector({
  data,
  exact,
  renderInspection,
  retryAfter,
  swaps,
  edit,
  view,
  headingRef,
  guidedSeed,
  guidedSwap,
  readOnly = false,
  onChange,
  onReplay,
  requestSwaps,
  onSwaps,
}: InspectorProps) {
  const headingId = useId();
  const lookupId = useId();
  const statusId = useId();
  const inspectionId = useId();
  const inspection = useRef<HTMLDivElement>(null);
  const focusInspection = useRef(false);
  const [lookupError, setLookupError] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const retryReady = useRetryReady(retryAt);
  const editBlocked = busy || !retryReady;
  const pending = useRef<AbortController | null>(null);
  const focusResult = useRef(false);
  const foundRow = useRef<HTMLTableRowElement>(null);
  const {
    bucket,
    filter,
    query,
    found,
    retainedSeed,
    replacementSeed,
    inspected,
  } = view;
  const { seed: startSeed, budget, labels, drawBuckets } = data;
  const bucketSeeds = useMemo(() => {
    const grouped: number[][] = labels.map(() => []);
    for (let offset = 0; offset < drawBuckets.length; offset++) {
      grouped[drawBuckets[offset]!]!.push(startSeed + offset);
    }
    return grouped;
  }, [drawBuckets, labels, startSeed]);
  const current = edit?.shuffledSeeds ?? data.shuffledSeeds;
  const retained = useMemo(() => new Set(current), [current]);
  const candidates = bucketSeeds[bucket]!;
  const candidateCount = data.candidates.counts[bucket]!;
  const retainedCount = data.retained.counts[bucket]!;
  const payout = data.payouts[bucket]!;
  const filtered = useMemo(
    () =>
      filter === "All"
        ? candidates
        : candidates.filter(
            (seed) => retained.has(seed) === (filter === "Retained"),
          ),
    [candidates, filter, retained],
  );
  const page = Math.min(
    view.page,
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1),
  );
  const firstRow = page * pageSize;
  const visible = filtered.slice(firstRow, firstRow + pageSize);
  const canSwap =
    retainedSeed !== undefined &&
    replacementSeed !== undefined &&
    drawBuckets[retainedSeed - startSeed] === bucket &&
    drawBuckets[replacementSeed - startSeed] === bucket &&
    retained.has(retainedSeed) &&
    !retained.has(replacementSeed);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  useLayoutEffect(() => {
    if (focusResult.current) {
      foundRow.current?.focus();
      focusResult.current = false;
    }
  }, [view]);

  useLayoutEffect(() => {
    if (focusInspection.current) {
      inspection.current?.focus();
      focusInspection.current = false;
    }
  }, [inspected]);

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = query.trim();
    const seed = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)
      ? Number(text.replaceAll(",", ""))
      : NaN;
    findSeed(seed);
  }

  function findSeed(seed: number, focus = true) {
    const targetBucket = drawBuckets[seed - startSeed];
    if (targetBucket === undefined) {
      setLookupError(
        budget === 0
          ? "This run contains no draws."
          : `Enter a drawn seed from ${count.format(startSeed)} through ${count.format(startSeed + budget - 1)}.`,
      );
      return;
    }
    setLookupError("");
    const keepFilter =
      filter === "All" || retained.has(seed) === (filter === "Retained");
    const targetFilter = keepFilter ? filter : "All";
    const seeds = bucketSeeds[targetBucket]!;
    const position =
      targetFilter === "All"
        ? seeds.indexOf(seed)
        : seeds
            .filter(
              (candidate) =>
                retained.has(candidate) === (targetFilter === "Retained"),
            )
            .indexOf(seed);
    focusResult.current = focus;
    onChange((previous) => ({
      ...selectBucket(previous, targetBucket),
      filter: targetFilter,
      page: Math.floor(position / pageSize),
      found: seed,
      query: count.format(seed),
    }));
  }

  const findGuidedSeed = useEffectEvent((seed: number) =>
    findSeed(seed, false),
  );
  useEffect(() => {
    if (guidedSeed !== undefined) findGuidedSeed(guidedSeed);
  }, [guidedSeed]);

  async function apply(
    next: readonly Swap[],
    message: string,
    clearPair: boolean,
  ) {
    if (readOnly || pending.current || !retryReady) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const result = await requestSwaps(next, controller.signal);
      if (controller.signal.aborted) return;
      onSwaps(next, result);
      if (clearPair) {
        onChange((previous) => ({
          ...previous,
          retainedSeed: undefined,
          replacementSeed: undefined,
        }));
      }
      setFeedback(message);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const seconds = retryAfter?.(failure);
      if (seconds) setRetryAt(Date.now() + seconds * 1_000);
      setError(
        failure instanceof Error
          ? failure.message
          : "The edit could not be verified. Retry the request.",
      );
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const swapActions = (
    <>
      <div className="bucket-swap-actions">
        <button
          type="button"
          className="button button-primary"
          aria-disabled={
            !canSwap || editBlocked || (Boolean(guidedSwap) && swaps.length > 0)
          }
          onClick={() => {
            if (
              canSwap &&
              !editBlocked &&
              (!guidedSwap || swaps.length === 0)
            ) {
              void apply(
                [...swaps, { retainedSeed, replacementSeed }],
                "Seeds swapped.",
                !guidedSwap,
              );
            }
          }}
        >
          Swap seeds
        </button>
        <button
          type="button"
          className="button button-secondary"
          aria-disabled={swaps.length === 0 || editBlocked}
          onClick={() => {
            if (swaps.length > 0 && !editBlocked)
              void apply(swaps.slice(0, -1), "Last swap undone.", !guidedSwap);
          }}
        >
          Undo last swap
        </button>
      </div>
      <p role="status">
        {busy
          ? "Verifying the sampling order…"
          : !retryReady
            ? "Retry available after the service wait."
            : feedback}
      </p>
      {error && <p role="alert">{error}</p>}
    </>
  );

  return (
    <section className="bucket-inspector" aria-labelledby={headingId}>
      <header className="bucket-panel">
        <div className="bucket-toolbar bucket-header">
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>
            Buckets
          </h2>
          <div className="bucket-header-actions">
            <label className="bucket-select">
              {exact ? "Exact payout" : "Payout bucket"}
              <select
                value={bucket}
                onChange={(event) => {
                  const next = Number(event.currentTarget.value);
                  onChange((previous) => selectBucket(previous, next));
                  setLookupError("");
                }}
              >
                {labels.map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <form className="bucket-lookup" onSubmit={lookup}>
              <label htmlFor={lookupId}>Find seed</label>
              <div>
                <input
                  id={lookupId}
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 50,430"
                  value={query}
                  aria-invalid={lookupError ? true : undefined}
                  aria-describedby={lookupError ? statusId : undefined}
                  onChange={(event) => {
                    const query = event.currentTarget.value;
                    onChange((previous) => ({ ...previous, query }));
                    setLookupError("");
                  }}
                />
                <button type="submit" className="button button-secondary">
                  Find
                </button>
              </div>
              {lookupError && (
                <p id={statusId} role="alert">
                  {lookupError}
                </p>
              )}
            </form>
          </div>
        </div>
        <div className="bucket-stats" role="group" aria-label="Selected bucket">
          <h3>{labels[bucket]} bucket</h3>
          <dl>
            <div>
              <dt>Payout</dt>
              <dd>{exact ? labels[bucket] : `${payout}×`}</dd>
            </div>
            <div>
              <dt>Candidates</dt>
              <dd>
                {count.format(candidateCount)} (
                {shareLabel(share(candidateCount, data.candidates.count))})
              </dd>
            </div>
            <div>
              <dt>Retained</dt>
              <dd>
                {count.format(retainedCount)} (
                {shareLabel(share(retainedCount, data.retained.count))})
              </dd>
            </div>
            <div>
              <dt>Quota</dt>
              <dd>{count.format(data.quotas[bucket]!)}</dd>
            </div>
            <div>
              <dt>Kept in bucket</dt>
              <dd>{shareLabel(share(retainedCount, candidateCount))}</dd>
            </div>
            <div>
              <dt>RTP contribution</dt>
              <dd>
                {points(share(retainedCount * payout, data.retained.count))}
              </dd>
            </div>
          </dl>
        </div>
      </header>

      <div className="bucket-columns">
        <section
          className="bucket-panel bucket-swap"
          aria-label={readOnly ? "Swap history" : "Swap seeds"}
        >
          {!readOnly && (
            <>
              <h3>Swap seeds</h3>
              <p>Choose one retained and one discarded seed in this bucket.</p>
              <dl>
                <div>
                  <dt>Retained seed</dt>
                  <dd>
                    {retainedSeed === undefined
                      ? "Choose a seed"
                      : count.format(retainedSeed)}
                  </dd>
                </div>
                <div>
                  <dt>Discarded seed</dt>
                  <dd>
                    {replacementSeed === undefined
                      ? "Choose a seed"
                      : count.format(replacementSeed)}
                  </dd>
                </div>
              </dl>
              {guidedSwap
                ? guidedSwap.controls &&
                  createPortal(swapActions, guidedSwap.controls)
                : swapActions}
            </>
          )}
          <details open={guidedSwap ? true : undefined}>
            <summary>Swap history ({count.format(swaps.length)})</summary>
            {swaps.length !== 0 && (
              <ol aria-label="Applied swaps">
                {swaps.map(({ retainedSeed, replacementSeed }, index) => (
                  <li key={index}>
                    {count.format(retainedSeed)} →{" "}
                    {count.format(replacementSeed)}
                  </li>
                ))}
              </ol>
            )}
            {edit ? (
              <p>
                Current fingerprint <code>{edit.fingerprint}</code>
              </p>
            ) : !readOnly ? (
              <button
                type="button"
                className="button button-secondary"
                aria-disabled={editBlocked}
                onClick={() => {
                  if (!editBlocked)
                    void apply([], "Original fingerprint loaded.", false);
                }}
              >
                Get original fingerprint
              </button>
            ) : null}
          </details>
        </section>

        <section
          className="bucket-panel bucket-list"
          aria-label="Candidate seeds"
        >
          <div className="bucket-toolbar">
            <h3>Candidate seeds</h3>
            <div
              className="bucket-filters"
              aria-label="Filter candidates"
              role="group"
              data-tour="bucket-seed-filter"
            >
              {filters.map((value) => (
                <button
                  key={value}
                  type="button"
                  className="button button-secondary"
                  aria-pressed={filter === value}
                  onClick={() =>
                    onChange((previous) =>
                      previous.filter === value
                        ? previous
                        : { ...previous, filter: value, page: 0 },
                    )
                  }
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          {renderInspection && inspected !== undefined && (
            <div id={inspectionId} ref={inspection} tabIndex={-1}>
              {renderInspection(inspected, retained.has(inspected))}
            </div>
          )}
          {visible.length > 0 ? (
            <table
              role="table"
              aria-label={`${labels[bucket]} candidates in draw order`}
            >
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Seed
                  </th>
                  <th role="columnheader" scope="col">
                    Draw
                  </th>
                  <th role="columnheader" scope="col">
                    Status
                  </th>
                  <th role="columnheader" scope="col">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {visible.map((seed) => {
                  const seedLabel = count.format(seed);
                  const draw = seed - startSeed + 1;
                  const kept = retained.has(seed);
                  const selected = kept
                    ? retainedSeed === seed
                    : replacementSeed === seed;
                  return (
                    <tr
                      role="row"
                      key={seed}
                      ref={found === seed ? foundRow : undefined}
                      tabIndex={found === seed ? -1 : undefined}
                      data-found={found === seed || undefined}
                    >
                      <th role="rowheader" scope="row">
                        {seedLabel}
                      </th>
                      <td role="cell">{count.format(draw)}</td>
                      <td role="cell" data-retained={kept}>
                        {kept ? "Retained" : "Discarded"}
                      </td>
                      <td role="cell">
                        <div className="bucket-row-actions">
                          {!readOnly && (
                            <button
                              type="button"
                              className="button button-secondary"
                              aria-pressed={selected}
                              aria-disabled={busy}
                              aria-label={`Select ${kept ? "retained" : "discarded"} seed ${seedLabel}`}
                              onClick={() => {
                                if (!busy)
                                  onChange((previous) => ({
                                    ...previous,
                                    [kept ? "retainedSeed" : "replacementSeed"]:
                                      selected ? undefined : seed,
                                  }));
                              }}
                            >
                              {selected ? "Selected" : "Select"}
                            </button>
                          )}
                          {renderInspection && (
                            <button
                              type="button"
                              className="button button-secondary"
                              aria-expanded={inspected === seed}
                              aria-controls={
                                inspected === seed ? inspectionId : undefined
                              }
                              aria-label={`Inspect seed ${seedLabel}`}
                              onClick={() => {
                                if (inspected === seed) {
                                  inspection.current?.focus();
                                  return;
                                }
                                focusInspection.current = true;
                                onChange((previous) => ({
                                  ...previous,
                                  inspected: seed,
                                }));
                              }}
                            >
                              Inspect
                            </button>
                          )}
                          <button
                            type="button"
                            className="button button-quiet"
                            aria-label={`Replay draw for seed ${seedLabel}`}
                            onClick={() => onReplay(draw)}
                            data-tour-replay={seed}
                          >
                            Replay draw
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p>
              No {filter === "All" ? "candidate" : filter.toLowerCase()} seeds
              in this bucket.
            </p>
          )}
          {filtered.length > pageSize && (
            <nav className="bucket-pagination" aria-label="Candidate pages">
              <button
                className="button button-secondary"
                type="button"
                aria-disabled={page === 0}
                onClick={() => {
                  if (page > 0)
                    onChange((previous) => ({ ...previous, page: page - 1 }));
                }}
              >
                Previous
              </button>
              <span aria-live="polite">
                {count.format(firstRow + 1)}–
                {count.format(firstRow + visible.length)} of{" "}
                {count.format(filtered.length)}
              </span>
              <button
                className="button button-secondary"
                type="button"
                aria-disabled={firstRow + pageSize >= filtered.length}
                onClick={() => {
                  if (firstRow + pageSize < filtered.length)
                    onChange((previous) => ({ ...previous, page: page + 1 }));
                }}
              >
                Next
              </button>
            </nav>
          )}
        </section>
      </div>
    </section>
  );
}
