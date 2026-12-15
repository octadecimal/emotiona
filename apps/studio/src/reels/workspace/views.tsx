import { Playback as SelectionPlayback } from "../../playback";
import { historyPlayback } from "./playback";
import { useMemo, useState } from "react";
import type { ReactNode, Ref } from "react";
import { percent } from "../draft/forecast-view";

import { historyMetrics, modelNames } from "./comparison";
import type { HistoryRun } from "./comparison";
import { seedKey } from "./run";

type ReelEntry = Extract<HistoryRun, { apiVersion: 3 }>;
export const missing = "—";
export const rate = (value: string | null) =>
  value === null ? missing : percent(value);
const count = new Intl.NumberFormat("en");
const pageSize = 24;

export function specFor(entry: HistoryRun) {
  return entry.apiVersion === 1 ? entry.spec : entry.submitted.spec;
}

export function Table({
  label,
  headers,
  children,
}: {
  label: string;
  headers: readonly string[];
  children: ReactNode;
}) {
  return (
    <div
      className="reel-table-scroll"
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      <table className="reel-workspace-table" aria-label={label}>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Pager({
  page,
  size,
  onChange,
  label,
}: {
  page: number;
  size: number;
  onChange: (page: number) => void;
  label: string;
}) {
  if (size <= pageSize) return null;
  return (
    <div className="reel-workspace-actions" aria-label={label}>
      <button
        type="button"
        disabled={page === 0}
        onClick={() => onChange(page - 1)}
      >
        Previous
      </button>
      <span>
        {page * pageSize + 1}–{Math.min(size, (page + 1) * pageSize)} of{" "}
        {count.format(size)}
      </span>
      <button
        type="button"
        disabled={(page + 1) * pageSize >= size}
        onClick={() => onChange(page + 1)}
      >
        Next
      </button>
    </div>
  );
}

function Shortfall({
  entry,
  onRecover,
}: {
  entry: HistoryRun;
  onRecover?: (() => void) | undefined;
}) {
  const spec = specFor(entry);
  const { retained } = historyMetrics(entry);
  const missingPlaces = spec.poolSize - retained.count;
  if (!missingPlaces) return null;
  return (
    <div className="reel-workspace-notice">
      <h3>{spec.budget === 0 ? "Zero draw budget" : "Pool shortfall"}</h3>
      <p>
        {missingPlaces} of {spec.poolSize} places unfilled after {spec.budget}{" "}
        draws.
      </p>
      {onRecover && (
        <button type="button" onClick={onRecover}>
          {spec.budget ? "Review fixed-budget recovery" : "Review draw budget"}
        </button>
      )}
    </div>
  );
}

export function Overview({
  entry,
  headingRef,
  onRecover,
}: {
  entry: HistoryRun;
  headingRef?: Ref<HTMLHeadingElement>;
  onRecover?: (() => void) | undefined;
}) {
  const spec = specFor(entry);
  const value = historyMetrics(entry);
  return (
    <section className="reel-workspace-card">
      <h2 tabIndex={-1} ref={headingRef}>
        Overview
      </h2>
      <p>
        {modelNames[entry.apiVersion]} · Start seed {spec.seed} · {spec.budget}{" "}
        draws
      </p>
      <dl className="reel-workspace-metrics">
        <div>
          <dt>Retained</dt>
          <dd>
            {value.retained.count}/{spec.poolSize}
          </dd>
        </div>
        <div>
          <dt>Candidate RTP</dt>
          <dd>{rate(value.candidates.rtpPercent)}</dd>
        </div>
        <div>
          <dt>Retained RTP</dt>
          <dd>{rate(value.retained.rtpPercent)}</dd>
        </div>
        <div>
          <dt>Retained hit rate</dt>
          <dd>{rate(value.retained.hitPercent)}</dd>
        </div>
        <div>
          <dt>Estimated fill</dt>
          <dd>{value.estimatedDraws} draws</dd>
        </div>
        <div>
          <dt>Observed fill</dt>
          <dd>
            {value.lastFillAt === null
              ? "Unfilled"
              : "Draw " + value.lastFillAt}
          </dd>
        </div>
      </dl>
      {value.forecast && (
        <p>
          {value.forecast.method === "exact" ? "Exact" : "Sampled"} joint
          forecast · {rate(value.forecast.expectedRtp)} exact expected RTP
        </p>
      )}
      <Shortfall entry={entry} onRecover={onRecover} />
    </section>
  );
}

function SeedOrder({
  label,
  seeds,
  onInspect,
}: {
  label: string;
  seeds: ArrayLike<number>;
  onInspect?: (seed: number) => void;
}) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  const visible = Array.from(
    { length: Math.min(seeds.length - start, pageSize) },
    (_, offset) => seeds[start + offset]!,
  );
  return (
    <section aria-label={label}>
      <h3>{label}</h3>
      {visible.length ? (
        <ol className="reel-seed-order" start={start + 1}>
          {visible.map((seed) => (
            <li key={seed}>
              {onInspect ? (
                <button type="button" onClick={() => onInspect(seed)}>
                  Seed {seed}
                </button>
              ) : (
                "Seed " + seed
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p>No retained seeds.</p>
      )}
      <Pager
        page={page}
        size={seeds.length}
        onChange={setPage}
        label={label + " pages"}
      />
    </section>
  );
}

export function Playback({
  entry,
  headingRef,
  onInspect,
}: {
  entry: HistoryRun;
  headingRef?: Ref<HTMLHeadingElement>;
  onInspect: (seed: number) => void;
}) {
  const spec = specFor(entry);
  const keys = historyMetrics(entry).keys;
  const original =
    entry.apiVersion === 1
      ? entry.run.shuffledSeeds
      : entry.apiVersion === 2
        ? entry.submitted.shuffledSeedIds
        : entry.submitted.shuffledSeedIds;
  const trace =
    entry.apiVersion === 1
      ? entry.run.drawBuckets
      : entry.submitted.drawKeyIndices;
  const [page, setPage] = useState(0);
  const members = useMemo(() => new Set(original), [original]);
  const playback = useMemo(() => historyPlayback(entry), [entry]);
  const start = page * pageSize;
  return (
    <section className="reel-workspace-card">
      <h2 tabIndex={-1} ref={headingRef}>
        Playback
      </h2>
      <SelectionPlayback
        run={playback}
        initialDraw={trace.length}
        edited={entry.apiVersion === 3 && Boolean(entry.swaps?.length)}
        {...(entry.apiVersion === 3 && {
          onInspectSeed: (_bucket: number, seed: number) => onInspect(seed),
        })}
      />
      <SeedOrder
        label="Original retained order"
        seeds={original}
        {...(entry.apiVersion === 3 && { onInspect })}
      />
      {trace.length ? (
        <>
          <Table
            label="Original draw trace"
            headers={["Draw", "Seed", "Exact return", "Original selection"]}
          >
            {Array.from(
              { length: Math.min(trace.length - start, pageSize) },
              (_, offset) => {
                const draw = start + offset;
                const seed = spec.seed + draw;
                return (
                  <tr key={seed}>
                    <td>{draw + 1}</td>
                    <td>
                      {entry.apiVersion === 3 ? (
                        <button type="button" onClick={() => onInspect(seed)}>
                          Seed {seed}
                        </button>
                      ) : (
                        seed
                      )}
                    </td>
                    <td>{keys[trace[draw]!]}</td>
                    <td>{members.has(seed) ? "Retained" : "Discarded"}</td>
                  </tr>
                );
              },
            )}
          </Table>
          <Pager
            page={page}
            size={trace.length}
            onChange={setPage}
            label="Draw trace pages"
          />
        </>
      ) : (
        <p>No draws at zero budget.</p>
      )}
    </section>
  );
}

export function Buckets({
  entry,
  headingRef,
  busy,
  onInspect,
  onUndo,
}: {
  entry: HistoryRun;
  headingRef?: Ref<HTMLHeadingElement>;
  busy: boolean;
  onInspect: (seed: number) => void;
  onUndo?: ((entry: ReelEntry) => void) | undefined;
}) {
  const metrics = historyMetrics(entry);
  const quotas = new Map(metrics.quotas.map(({ key, count }) => [key, count]));
  const [key, setKey] = useState("");
  const seeds = useMemo(() => {
    if (!key || entry.apiVersion !== 3) return metrics.seeds;
    return Array.from(metrics.seeds).filter(
      (seed) => seedKey(entry.submitted, seed) === key,
    );
  }, [entry, key, metrics.seeds]);
  return (
    <section className="reel-workspace-card">
      <h2 tabIndex={-1} ref={headingRef}>
        Buckets
      </h2>
      <div className="reel-workspace-actions">
        {entry.apiVersion === 3 && (
          <>
            <label>
              Pool return
              <select
                value={key}
                onChange={(event) => setKey(event.currentTarget.value)}
              >
                <option value="">All returns</option>
                {metrics.keys.map((key) => (
                  <option key={key}>{key}</option>
                ))}
              </select>
            </label>
            {onUndo && (
              <button
                type="button"
                disabled={busy || !entry.swaps?.length}
                onClick={() => onUndo(entry)}
              >
                Undo swap
              </button>
            )}
          </>
        )}
      </div>
      <SeedOrder
        key={key}
        label="Current retained order"
        seeds={seeds}
        {...(entry.apiVersion === 3 && { onInspect })}
      />
      <Table
        label="Pool buckets"
        headers={["Exact return", "Quota", "Drawn", "Retained", "Deficit"]}
      >
        {metrics.keys.map((key, index) => {
          const quota = quotas.get(key);
          const retained = metrics.retained.counts[index] ?? 0;
          return (
            <tr key={key}>
              <th scope="row">{key}</th>
              <td>{quota ?? missing}</td>
              <td>{metrics.candidates.counts[index]}</td>
              <td>{retained}</td>
              <td>{Math.max(0, (quota ?? 0) - retained)}</td>
            </tr>
          );
        })}
      </Table>
    </section>
  );
}

export function Checks({
  entry,
  headingRef,
  children,
  onRecover,
}: {
  children?: ReactNode;
  entry: HistoryRun;
  headingRef?: Ref<HTMLHeadingElement>;
  onRecover?: (() => void) | undefined;
}) {
  const checks = (entry.apiVersion === 1 ? entry.run : entry.submitted.run)
    .checks;
  const labels = [
    ["rtp", "RTP"],
    ["hitRate", "Hit rate"],
    ["volatility", "Volatility"],
    ["poolSize", "Pool size"],
    ["quotas", "Quotas"],
  ] as const;
  return (
    <section className="reel-workspace-card">
      <h2 tabIndex={-1} ref={headingRef}>
        Checks
      </h2>
      <p>{Object.values(checks).filter(Boolean).length} of 5 checks passed.</p>
      <Table label="Run checks" headers={["Check", "Result"]}>
        {labels.map(([key, label]) => (
          <tr key={key}>
            <th scope="row">{label}</th>
            <td>{checks[key] ? "Pass" : "Fail"}</td>
          </tr>
        ))}
      </Table>
      <Shortfall entry={entry} onRecover={onRecover} />
      {children}
    </section>
  );
}
