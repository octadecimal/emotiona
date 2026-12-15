import { useId, useState } from "react";
import type { SymbolDraft } from "../index";
import { exactOrder, rawUnits, symbolArt } from "./authoring";
import { PreciseField } from "./precise-field";
import type { SymbolEditorForecast, SymbolEditorPlan } from "./projection";

export function percent(value: number | null | undefined) {
  return value == null ? "—" : `${value.toFixed(2)}%`;
}

export function payoutLabel(key: string) {
  if (key.endsWith("/1")) return `${key.slice(0, -2)}×`;
  return `${key}×`;
}

function delta(
  value: number | null | undefined,
  initial: number | null | undefined,
  unit: string,
  places = 2,
) {
  if (value == null || initial == null || value === initial) return "";
  const change = value - initial;
  if (Number(change.toFixed(places)) === 0) return "";
  return ` (${change > 0 ? "+" : ""}${change.toFixed(places)} ${unit})`;
}

export function ExampleGrid({
  forecast,
  draft,
}: {
  forecast: SymbolEditorForecast | undefined;
  draft: SymbolDraft;
}) {
  const example = forecast?.example;
  if (!example) return null;
  const symbols = new Map(draft.symbols.map((symbol) => [symbol.id, symbol]));
  const { columns, rows } = draft.paylines.dimensions;
  const winners = new Set(example.wins.flatMap(({ cells }) => cells));
  return (
    <section className="symbol-card symbol-example" aria-label="Example grid">
      <h2>Example grid</h2>
      <div
        className="symbol-example-grid"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        aria-label={`${columns} columns by ${rows} rows`}
        role="group"
      >
        {example.cells.map((id, index) => {
          const symbol = symbols.get(id);
          const name = symbol?.name ?? id;
          // The coordinate is the cell's identity even when its symbol changes.
          const coordinate = `${Math.floor(index / columns) + 1}:${(index % columns) + 1}`;
          return (
            <span
              key={coordinate}
              className={winners.has(index) ? "symbol-win" : ""}
            >
              <span aria-hidden="true">{symbolArt(symbol?.art ?? "")}</span>
              <span className="symbol-sr-only">
                {name}
                {winners.has(index) ? ", winning cell" : ""}
              </span>
            </span>
          );
        })}
      </div>
      <p>
        <strong>{payoutLabel(example.key)}</strong> normalized return on{" "}
        {draft.mode === "lines" ? draft.paylines.paths.length : 1} staked
      </p>
      {example.wins.length ? (
        <ul className="symbol-winners">
          {example.wins.map(({ label, award, cells }) => (
            <li key={label}>
              {label} · {(award / 100).toLocaleString()}× ·{" "}
              {cells
                .map(
                  (cell) =>
                    `R${Math.floor(cell / columns) + 1}C${(cell % columns) + 1}`,
                )
                .join(", ")}
            </li>
          ))}
        </ul>
      ) : (
        <p>No wins on this grid.</p>
      )}
    </section>
  );
}

export function quotaFieldIssue(
  value: string,
  key: string,
  forecast: SymbolEditorForecast | undefined,
) {
  const parsed = rawUnits(value, 0, 500_000);
  if (parsed.issue) return parsed.issue;
  if (!parsed.value || !forecast) return "";
  const support = forecast.support(key);
  if (support === "impossible")
    return "Known impossible for this model. Set this count to zero.";
  if (support === "unseen")
    return "Unseen in the sample. Set this count to zero, reconcile, or return to fitted counts.";
  return "";
}

export function ForecastPanel({
  forecast,
  fresh,
  baseline,
  plan,
  initialPlan,
  draft,
  added,
  removed,
  duplicate,
  onReconcile,
  onQuotaMode,
  onCount,
  onUndoSlider,
  onSettle,
}: {
  forecast: SymbolEditorForecast;
  fresh: boolean;
  baseline: SymbolEditorForecast | undefined;
  plan: SymbolEditorPlan | undefined;
  initialPlan: SymbolEditorPlan | undefined;
  draft: SymbolDraft;
  added: readonly string[];
  removed: readonly string[];
  duplicate: boolean;
  onReconcile: () => void;
  onQuotaMode: (mode: "fitted" | "explicit") => void;
  onCount: (key: string, count: string, source: "text" | "slider") => void;
  onUndoSlider: (key: string, opening: string) => void;
  onSettle: (endEdit?: boolean) => void;
}) {
  const title = useId();
  const filterId = useId();
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [focusedOrder, setFocusedOrder] = useState<ReadonlyMap<
    string,
    number
  > | null>(null);
  const odds = new Map(forecast.odds.map((entry) => [entry.key, entry]));
  const initialOdds = new Map(
    baseline?.odds.map((entry) => [entry.key, entry.probability]),
  );
  const counts = new Map(
    draft.quotas.mode === "explicit"
      ? draft.quotas.counts.map(({ key, count }) => [key, count])
      : [],
  );
  const fitted = new Map(plan?.counts.map(({ key, count }) => [key, count]));
  const initialCounts = new Map(
    initialPlan?.counts.map(({ key, count }) => [key, count]),
  );
  const addedSet = new Set(added);
  const removedSet = new Set(removed);
  const funded = new Set(
    draft.quotas.mode === "explicit"
      ? draft.quotas.counts
          .filter(({ count }) => (rawUnits(count, 0, 500_000).value ?? 0) > 0)
          .map(({ key }) => key)
      : plan?.counts.filter(({ count }) => count > 0).map(({ key }) => key),
  );
  const query = filter.trim().replace(/×$/u, "");
  const exactQuery = /^[0-9]+\/[0-9]+$/u.test(query);
  const position = (key: string) =>
    focusedOrder?.get(key) ?? Number.MAX_SAFE_INTEGER;
  const needsReview = (key: string) => addedSet.has(key) || removedSet.has(key);
  const rows = [...new Set([...odds.keys(), ...counts.keys()])]
    .filter((key) => (exactQuery ? key === query : key.includes(query)))
    .sort(
      (a, b) =>
        position(a) - position(b) ||
        Number(funded.has(b)) - Number(funded.has(a)) ||
        Number(needsReview(b)) - Number(needsReview(a)) ||
        Number(Boolean((odds.get(b)?.probability ?? 0) > 0)) -
          Number(Boolean((odds.get(a)?.probability ?? 0) > 0)) ||
        exactOrder(a, b),
    );
  const pageSize = 12;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  return (
    <section className="symbol-projection" aria-labelledby={title}>
      <h3 id={title}>Expected payout odds</h3>
      <p>
        <strong>{forecast.method}.</strong> {forecast.uncertainty}
      </p>
      {!fresh && (
        <p>Showing the last valid forecast while the draft changes.</p>
      )}
      <dl className="symbol-metrics">
        <div>
          <dt>{forecast.candidateRtpLabel}</dt>
          <dd>
            {percent(forecast.candidateRtp)}
            {delta(forecast.candidateRtp, baseline?.candidateRtp, "pp")}
          </dd>
        </div>
        <div>
          <dt>Candidate hits</dt>
          <dd>
            {percent(forecast.hitRate)}
            {delta(forecast.hitRate, baseline?.hitRate, "pp")}
          </dd>
        </div>
        {plan && !plan.issue && (
          <>
            <div>
              <dt>Planned retained RTP</dt>
              <dd>
                {percent(plan.projectedRtp)}
                {delta(plan.projectedRtp, initialPlan?.projectedRtp, "pp")}
              </dd>
            </div>
            <div>
              <dt>Planned retained hits</dt>
              <dd>
                {percent(plan.projectedHits)}
                {delta(plan.projectedHits, initialPlan?.projectedHits, "pp")}
              </dd>
            </div>
            <div>
              <dt>Planned σ</dt>
              <dd>
                {plan.projectedSigma?.toFixed(2) ?? "—"}×
                {delta(plan.projectedSigma, initialPlan?.projectedSigma, "×")}
              </dd>
            </div>
            <div className="symbol-estimated-draws">
              <dt>Estimated draws</dt>
              <dd>
                {plan.estimatedDraws} · {payoutLabel(plan.limitingKey)} limiting
                {delta(
                  Number(plan.estimatedDraws),
                  initialPlan ? Number(initialPlan.estimatedDraws) : undefined,
                  "draws",
                  0,
                )}
              </dd>
            </div>
          </>
        )}
      </dl>
      {plan && <p>{plan.label}</p>}
      {plan &&
        !plan.issue &&
        Number(plan.estimatedDraws) > Number(draft.budget) && (
          <p className="symbol-warning">
            Estimated draws exceed the draw budget.
          </p>
        )}
      <div className="symbol-actions">
        <label className="symbol-field">
          Counts
          <select
            value={draft.quotas.mode}
            onChange={(event) =>
              onQuotaMode(
                event.currentTarget.value === "explicit"
                  ? "explicit"
                  : "fitted",
              )
            }
          >
            <option value="fitted">Fitted counts</option>
            <option
              value="explicit"
              disabled={!fresh && draft.quotas.mode !== "explicit"}
            >
              Explicit counts
            </option>
          </select>
        </label>
        <div className="symbol-field">
          <label htmlFor={filterId}>Find payout by exact key</label>
          <input
            id={filterId}
            type="search"
            placeholder="e.g. 4/5"
            value={filter}
            onChange={(event) => {
              setFilter(event.currentTarget.value);
              setPage(0);
            }}
          />
        </div>
      </div>
      {(added.length > 0 || removed.length > 0 || duplicate) && (
        <div className="symbol-warning">
          <p>
            Reconcile payout keys before applying. {added.length} added,{" "}
            {removed.length} removed. Surviving counts stay with their exact
            keys.
          </p>
          {duplicate && (
            <p>Duplicate keys must be reduced to one count each.</p>
          )}
          <button type="button" onClick={onReconcile}>
            Reconcile keys
          </button>
        </div>
      )}
      {draft.quotas.mode === "explicit" && (
        <p>
          Explicit total{" "}
          {[...counts.values()].reduce(
            (sum, value) => sum + (rawUnits(value, 0, 500_000).value ?? 0),
            0,
          )}{" "}
          of {draft.poolSize}
        </p>
      )}
      <ul
        className="symbol-odds-list"
        aria-label="Payout keys"
        onFocus={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            // Keep text and slider focus on the same row and page until focus leaves.
            setFocusedOrder(new Map(rows.map((key, index) => [key, index])));
          }
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setFocusedOrder(null);
        }}
      >
        {rows
          .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
          .map((key) => {
            const entry = odds.get(key);
            const probability = entry?.probability ?? 0;
            const initial = baseline ? (initialOdds.get(key) ?? 0) : undefined;
            const authored = counts.get(key);
            const planned = fitted.get(key);
            const displayedCount =
              authored === undefined
                ? planned
                : rawUnits(authored, 0, 500_000).value;
            const support = forecast.support(key);
            return (
              <li key={key} className="symbol-odds-row">
                <div>
                  <strong>{payoutLabel(key)}</strong>
                  <small>
                    {key}{" "}
                    {addedSet.has(key)
                      ? "· Added"
                      : removedSet.has(key)
                        ? "· Removed"
                        : ""}
                  </small>
                </div>
                <div>
                  <span>
                    {support === "unseen"
                      ? "Unseen"
                      : support === "impossible"
                        ? "Impossible"
                        : probability < 0.0001
                          ? "<0.01%"
                          : percent(probability * 100)}
                  </span>
                  <small>
                    {entry?.sparse ? "Sparse " : ""}
                    {delta(
                      probability * 100,
                      initial === undefined ? undefined : initial * 100,
                      "pp",
                    ).trim()}
                  </small>
                </div>
                <div>
                  {authored === undefined ? (
                    <span>
                      {draft.quotas.mode === "explicit"
                        ? "Reconcile to edit"
                        : `${planned ?? "—"} fitted`}
                    </span>
                  ) : (
                    <PreciseField
                      label={`Count for ${key}`}
                      value={authored}
                      issue={quotaFieldIssue(
                        authored,
                        key,
                        fresh ? forecast : undefined,
                      )}
                      inputMode="numeric"
                      slider={{
                        min: 0,
                        max: Math.max(
                          1,
                          rawUnits(draft.poolSize, 0, 500_000).value ?? 0,
                        ),
                      }}
                      onChange={(value, source) => onCount(key, value, source)}
                      onUndoSlider={(opening) => onUndoSlider(key, opening)}
                      onSettle={onSettle}
                    />
                  )}
                  <small>
                    {delta(
                      displayedCount,
                      initialCounts.get(key) ?? (initialPlan ? 0 : undefined),
                      "seeds",
                      0,
                    ).trim()}
                  </small>
                </div>
              </li>
            );
          })}
      </ul>
      {!rows.length && <p>No matching payout keys.</p>}
      {pages > 1 && (
        <div className="symbol-actions" aria-label="Payout pages">
          <button
            type="button"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous payouts
          </button>
          <span>
            Page {currentPage + 1} of {pages}
          </span>
          <button
            type="button"
            disabled={currentPage + 1 === pages}
            onClick={() => setPage(currentPage + 1)}
          >
            Next payouts
          </button>
        </div>
      )}
    </section>
  );
}
