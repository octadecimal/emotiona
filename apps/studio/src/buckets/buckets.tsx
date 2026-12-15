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
import type { TourAttempt } from "../tour/scene";
import "./buckets.css";

const count = new Intl.NumberFormat("en-US");
const pageSize = 20;
const filters = ["All", "Retained", "Discarded"] as const;
export const referenceBucket = 8;
export const referenceSeed = 50_430;
export const referenceDraw = 2_140;
export const referenceReplacementSeed = 256_902;

export interface GuidedBucketAction {
  readonly action: "Discarded" | "Retained" | "find" | "replay";
  readonly controls: HTMLElement | null;
  readonly attempt: TourAttempt;
}

export interface GuidedSwap {
  readonly controls: HTMLElement | null;
  readonly signal: AbortSignal;
  complete(message: string): void;
}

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
  readonly guidedBucket?: GuidedBucketAction | undefined;
  readonly guidedSwap?: GuidedSwap | undefined;
  readonly practice?: boolean;
  readonly readOnly?: boolean;
  readonly onChange: (change: (view: BucketView) => BucketView) => void;
  readonly onReplay: (draw: number) => boolean | void;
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
  guidedSwap,
  requestSwaps,
}: Pick<InspectorProps, "headingRef" | "requestSwaps"> & {
  readonly spec: RunSpec;
  readonly original: Run;
  readonly guidedSwap: GuidedSwap | undefined;
}) {
  const [view, setView] = useState<BucketView>({
    ...initialBucketView,
    bucket: referenceBucket,
    retainedSeed: referenceSeed,
    replacementSeed: referenceReplacementSeed,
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
      guidedSwap={guidedSwap}
      practice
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
  guidedBucket,
  guidedSwap,
  practice = Boolean(guidedSwap),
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
    if (guidedBucket?.action === "find") {
      if (guidedBucket.attempt.signal.aborted) return;
      if (seed !== referenceSeed) {
        setLookupError("Enter seed 50,430.");
        return;
      }
      const located = locateSeed(seed);
      if (located?.filter !== "Retained" || !matchesReferenceRow(seed)) {
        setLookupError("Seed 50,430 must be in the Retained list.");
        return;
      }
      showSeed(located, false);
      guidedBucket.attempt.complete(
        "Found retained seed 50,430 in the 100×+ bucket.",
      );
      return;
    }
    findSeed(seed);
  }

  function matchesReferenceRow(seed: number) {
    return (
      budget === 500_000 &&
      bucket === referenceBucket &&
      payout === 150 &&
      seed - startSeed + 1 === referenceDraw &&
      drawBuckets[seed - startSeed] === bucket &&
      retained.has(seed)
    );
  }

  function locateSeed(seed: number) {
    const targetBucket = drawBuckets[seed - startSeed];
    if (targetBucket === undefined) return;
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
    if (position >= 0)
      return {
        bucket: targetBucket,
        filter: targetFilter,
        page: Math.floor(position / pageSize),
        found: seed,
      };
  }

  function showSeed(
    located: NonNullable<ReturnType<typeof locateSeed>>,
    focus: boolean,
  ) {
    setLookupError("");
    focusResult.current = focus;
    onChange((previous) => ({
      ...selectBucket(previous, located.bucket),
      ...located,
      query: count.format(located.found),
    }));
  }

  function findSeed(seed: number, focus = true) {
    const located = locateSeed(seed);
    if (located) showSeed(located, focus);
    else
      setLookupError(
        budget === 0
          ? "This run contains no draws."
          : `Enter a drawn seed from ${count.format(startSeed)} through ${count.format(startSeed + budget - 1)}.`,
      );
  }

  const guidedSignal = guidedBucket?.attempt.signal;
  useLayoutEffect(() => {
    if (guidedSignal) setLookupError("");
  }, [guidedSignal]);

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
    if (
      readOnly ||
      pending.current ||
      !retryReady ||
      guidedSwap?.signal.aborted
    )
      return;
    const controller = new AbortController();
    function abort() {
      controller.abort();
    }
    guidedSwap?.signal.addEventListener("abort", abort, { once: true });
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
      const undone = swaps.at(-1);
      if (guidedSwap && next.length === 0 && undone)
        guidedSwap.complete(
          `Swapped ${count.format(undone.retainedSeed)} → ${count.format(undone.replacementSeed)} with ${count.format(retainedCount)} still kept. Undo restored the original selection and cleared the practice history.`,
        );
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
      guidedSwap?.signal.removeEventListener("abort", abort);
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const undoing = swaps.length > 0;
  const guidedSwapAction = (
    <>
      <button
        type="button"
        className="button button-primary"
        data-tour-focus=""
        aria-disabled={editBlocked || (!undoing && !canSwap)}
        onClick={() => {
          if (editBlocked) return;
          if (undoing) void apply([], "Last swap undone.", false);
          else if (canSwap) {
            void apply(
              [{ retainedSeed, replacementSeed }],
              `${count.format(retainedCount)} results are still kept. Undo last swap to restore seed ${count.format(retainedSeed)}.`,
              false,
            );
          }
        }}
      >
        {undoing ? "Undo last swap" : "Swap seeds"}
      </button>
      <p role="status">{busy ? "Verifying the sampling order…" : feedback}</p>
      {error && <p role="alert">{error}</p>}
    </>
  );
  const swapActions = (
    <>
      <div className="bucket-swap-actions">
        <button
          type="button"
          className="button button-primary"
          aria-disabled={!canSwap || editBlocked}
          onClick={() => {
            if (canSwap && !editBlocked) {
              void apply(
                [...swaps, { retainedSeed, replacementSeed }],
                "Seeds swapped.",
                true,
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
              void apply(swaps.slice(0, -1), "Last swap undone.", true);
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
  const lookupForm = (
    <form className="bucket-lookup" onSubmit={lookup}>
      <label htmlFor={lookupId}>Find seed</label>
      <div>
        <input
          id={lookupId}
          type="text"
          inputMode="numeric"
          placeholder="e.g. 50,430"
          value={query}
          data-tour-focus={guidedBucket?.action === "find" ? "" : undefined}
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
  );
  const filterActions = (
    <div
      className="bucket-filters"
      aria-label="Filter candidates"
      role="group"
      data-tour="bucket-seed-filter"
    >
      {filters.map((value) => {
        const guided =
          guidedBucket?.action === value ? guidedBucket : undefined;
        return (
          <button
            key={value}
            type="button"
            className="button button-secondary"
            aria-pressed={filter === value}
            data-tour-focus={guided ? "" : undefined}
            onClick={() => {
              if (guidedBucket?.attempt.signal.aborted) return;
              onChange((previous) =>
                previous.filter === value
                  ? previous
                  : { ...previous, filter: value, page: 0 },
              );
              if (guided)
                guided.attempt.complete(
                  value === "Discarded"
                    ? "Discarded shows the 81 extra 150× candidates."
                    : "Retained shows the 59 candidates that made it into the pool.",
                );
            }}
          >
            {value}
          </button>
        );
      })}
    </div>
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
            {guidedBucket?.action === "find"
              ? guidedBucket.controls &&
                createPortal(lookupForm, guidedBucket.controls)
              : lookupForm}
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
              {practice
                ? guidedSwap?.controls &&
                  createPortal(guidedSwapAction, guidedSwap.controls)
                : swapActions}
            </>
          )}
          <details open={practice ? true : undefined}>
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
            ) : !readOnly && !practice ? (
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
            {guidedBucket?.action === "Retained" ||
            guidedBucket?.action === "Discarded"
              ? guidedBucket.controls &&
                createPortal(filterActions, guidedBucket.controls)
              : filterActions}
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
                  const guidedReplay =
                    guidedBucket?.action === "replay" &&
                    seed === referenceSeed &&
                    filter === "Retained" &&
                    found === seed &&
                    matchesReferenceRow(seed)
                      ? guidedBucket
                      : undefined;
                  const replay = (
                    <button
                      type="button"
                      className={
                        guidedReplay
                          ? "button button-primary"
                          : "button button-quiet"
                      }
                      aria-label={`Replay draw for seed ${seedLabel}`}
                      data-tour-focus={guidedReplay ? "" : undefined}
                      onClick={() => {
                        if (guidedReplay?.attempt.signal.aborted) return;
                        if (onReplay(draw) === false) return;
                        guidedReplay?.attempt.complete(
                          "Replayed retained seed 50,430 at draw 2,140. It paid 150×.",
                        );
                      }}
                      data-tour-replay={seed}
                    >
                      Replay draw
                    </button>
                  );
                  return (
                    <tr
                      role="row"
                      key={seed}
                      ref={found === seed ? foundRow : undefined}
                      tabIndex={found === seed ? -1 : undefined}
                      data-found={found === seed || undefined}
                      data-tour-candidate={seed}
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
                          {guidedReplay
                            ? guidedReplay.controls &&
                              createPortal(replay, guidedReplay.controls)
                            : replay}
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
