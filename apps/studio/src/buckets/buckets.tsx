import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent, Ref } from "react";
import { PAYOUTS } from "../targets/service";
import type { Run, RunSpec, Swap, SwapResult } from "../targets/service";
import { bucketLabels } from "../targets/targets-sheet";
import { points, share, shareLabel } from "../overview/format";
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
      };
}

interface BucketsProps {
  readonly spec: RunSpec;
  readonly original: Run;
  readonly swaps: readonly Swap[];
  readonly edit: SwapResult | undefined;
  readonly view: BucketView;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly guidedSeed?: number | undefined;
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
  swaps,
  edit,
  view,
  headingRef,
  guidedSeed,
  readOnly = false,
  onChange,
  onReplay,
  requestSwaps,
  onSwaps,
}: BucketsProps) {
  const headingId = useId();
  const lookupId = useId();
  const statusId = useId();
  const [lookupError, setLookupError] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const focusResult = useRef(false);
  const foundRow = useRef<HTMLTableRowElement>(null);
  const { bucket, filter, page, query, found, retainedSeed, replacementSeed } =
    view;
  const bucketSeeds = useMemo(() => {
    const grouped: number[][] = bucketLabels.map(() => []);
    original.drawBuckets.forEach((index, offset) => {
      grouped[index]!.push(spec.seed + offset);
    });
    return grouped;
  }, [original.drawBuckets, spec.seed]);
  const current = edit?.shuffledSeeds ?? original.shuffledSeeds;
  const retained = useMemo(() => new Set(current), [current]);
  const candidates = bucketSeeds[bucket]!;
  const candidateCount = original.candidates.counts[bucket]!;
  const retainedCount = original.retained.counts[bucket]!;
  const payout = PAYOUTS[bucket]!;
  const filtered = useMemo(
    () =>
      filter === "All"
        ? candidates
        : candidates.filter(
            (seed) => retained.has(seed) === (filter === "Retained"),
          ),
    [candidates, filter, retained],
  );
  const firstRow = page * pageSize;
  const visible = filtered.slice(firstRow, firstRow + pageSize);
  const canSwap =
    retainedSeed !== undefined &&
    replacementSeed !== undefined &&
    retained.has(retainedSeed) &&
    !retained.has(replacementSeed);

  useLayoutEffect(() => () => pending.current?.abort(), []);

  useLayoutEffect(() => {
    if (focusResult.current) {
      foundRow.current?.focus();
      focusResult.current = false;
    }
  }, [view]);

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = query.trim();
    const seed = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)
      ? Number(text.replaceAll(",", ""))
      : NaN;
    findSeed(seed);
  }

  function findSeed(seed: number, focus = true) {
    const targetBucket = original.drawBuckets[seed - spec.seed];
    if (targetBucket === undefined) {
      setLookupError(
        spec.budget === 0
          ? "This run contains no draws."
          : `Enter a drawn seed from ${count.format(spec.seed)} through ${count.format(spec.seed + spec.budget - 1)}.`,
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
    if (readOnly || pending.current) return;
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

  return (
    <section className="bucket-inspector" aria-labelledby={headingId}>
      <header className="bucket-panel">
        <div className="bucket-toolbar bucket-header">
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>
            Buckets
          </h2>
          <div className="bucket-header-actions">
            <label className="bucket-select">
              Payout bucket
              <select
                value={bucket}
                onChange={(event) => {
                  const next = Number(event.currentTarget.value);
                  onChange((previous) => selectBucket(previous, next));
                  setLookupError("");
                }}
              >
                {bucketLabels.map((label, index) => (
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
          <h3>{bucketLabels[bucket]} bucket</h3>
          <dl>
            <div>
              <dt>Payout</dt>
              <dd>{payout}×</dd>
            </div>
            <div>
              <dt>Candidates</dt>
              <dd>
                {count.format(candidateCount)} (
                {shareLabel(share(candidateCount, original.candidates.count))})
              </dd>
            </div>
            <div>
              <dt>Retained</dt>
              <dd>
                {count.format(retainedCount)} (
                {shareLabel(share(retainedCount, original.retained.count))})
              </dd>
            </div>
            <div>
              <dt>Quota</dt>
              <dd>{count.format(original.plan.quotas[bucket]!)}</dd>
            </div>
            <div>
              <dt>Kept in bucket</dt>
              <dd>{shareLabel(share(retainedCount, candidateCount))}</dd>
            </div>
            <div>
              <dt>RTP contribution</dt>
              <dd>
                {points(share(retainedCount * payout, original.retained.count))}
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
              <div className="bucket-swap-actions">
                <button
                  type="button"
                  className="button button-primary"
                  aria-disabled={!canSwap || busy}
                  onClick={() => {
                    if (canSwap && !busy) {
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
                  aria-disabled={swaps.length === 0 || busy}
                  onClick={() => {
                    if (swaps.length > 0 && !busy)
                      void apply(swaps.slice(0, -1), "Last swap undone.", true);
                  }}
                >
                  Undo last swap
                </button>
              </div>
              <p role="status">
                {busy ? "Verifying the sampling order…" : feedback}
              </p>
              {error && <p role="alert">{error}</p>}
            </>
          )}
          <details>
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
                aria-disabled={busy}
                onClick={() => {
                  if (!busy)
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
          {visible.length > 0 ? (
            <table
              role="table"
              aria-label={`${bucketLabels[bucket]} candidates in draw order`}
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
                  const draw = seed - spec.seed + 1;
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
