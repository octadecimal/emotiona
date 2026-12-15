import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import {
  prepareSymbolForecast,
  prepareSymbolPlan,
  SYMBOL_PAYLINE_BOUNDS,
  symbolTiersAffectedByGrid,
} from "../index";
import type { SymbolDraft, SymbolDraftEntry, SymbolRunSpec } from "../index";
import { PaylineEditor, editPaylines, validatePaylines } from "../paylines";
import type { PaylineAction } from "../paylines";
import { PaylineResizeControls } from "../paylines/payline-editor";
import {
  art,
  authoringIssues,
  explicitCounts,
  provesEveryGridPays,
  quotaChanges,
  rawUnits,
  symbolArt,
} from "./authoring";
import {
  ExampleGrid,
  ForecastPanel,
  percent,
  quotaFieldIssue,
} from "./forecast-panel";
import { PreciseField } from "./precise-field";
import type {
  SymbolEditorForecast,
  SymbolEditorPlan,
  SymbolEditorProjection,
} from "./projection";
import { RetryCalculation } from "./retry-calculation";
import { useProjection } from "./use-projection";
import "./symbol-editor.css";

export interface SymbolEditorApplied {
  readonly draft: SymbolDraft;
  readonly spec: SymbolRunSpec;
  readonly forecast: SymbolEditorForecast;
  readonly plan: SymbolEditorPlan;
}

export interface SymbolEditorProps {
  /** Key the editor by host editing session when switching between drafts. */
  readonly draft: SymbolDraft;
  readonly onChange: (draft: SymbolDraft) => void;
  readonly onApply: (result: SymbolEditorApplied) => void;
  readonly onCancel: () => void;
  readonly projection: SymbolEditorProjection;
  readonly separator?: "." | ",";
  readonly sandbox?: boolean;
}

const modes = { lines: "Lines", "any-pays": "Any Pays" } as const;
const detectedSeparator = new Intl.NumberFormat()
  .formatToParts(1.5)
  .some(({ type, value }) => type === "decimal" && value === ",")
  ? ","
  : ".";
const planFields = [
  ["poolSize", "/poolSize", "Pool size", "numeric"],
  ["budget", "/budget", "Draw budget", "numeric"],
  ["seed", "/seed", "Seed", "numeric"],
  ["rtp", "/rtpMicros", "Target RTP (%)", "decimal"],
  ["hitRate", "/hitMicros", "Target hits (%)", "decimal"],
] as const;

type FieldSource = "text" | "slider";

export function SymbolEditor({
  draft,
  onChange,
  onApply,
  onCancel,
  projection,
  sandbox,
  separator = detectedSeparator,
}: SymbolEditorProps) {
  const titleId = useId();
  const listId = useId();
  const deleteId = useId();
  const [past, setPast] = useState<readonly SymbolDraft[]>([]);
  const group = useRef<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [editing, setEditing] = useState(false);
  const [review, setReview] = useState(false);
  const [geometryOpened, setGeometryOpened] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);

  const forecastRequest = prepareSymbolForecast(draft, separator);
  const planRequest = prepareSymbolPlan(draft, separator);
  const forecastKey = forecastRequest.valid
    ? JSON.stringify(forecastRequest.value)
    : null;
  const forecast = useProjection(
    forecastKey,
    projection,
    (signal) => {
      if (!forecastRequest.valid) throw forecastRequest.issue;
      return projection.forecast(forecastRequest.value, signal);
    },
    editing,
  );
  const displayedForecast = forecast.value ?? forecast.latest;
  const reconciliation = forecast.value
    ? quotaChanges(draft, forecast.value)
    : { added: [], removed: [], duplicate: false };
  const selectedIndex = Math.min(selected, draft.symbols.length - 1);
  const symbol = draft.symbols[selectedIndex];
  const fieldIssues = authoringIssues(draft, separator);
  for (const result of [forecastRequest, planRequest]) {
    if (
      !result.valid &&
      result.issue.path &&
      !fieldIssues.has(result.issue.path)
    )
      fieldIssues.set(result.issue.path, result.issue.message);
  }

  const quotaIssue =
    draft.quotas.mode === "explicit" &&
    draft.quotas.counts.some(({ key, count }) =>
      quotaFieldIssue(count, key, forecast.value),
    );
  const needsReconciliation = Boolean(
    reconciliation.added.length ||
    reconciliation.removed.length ||
    reconciliation.duplicate,
  );
  const usablePlan =
    forecast.value && planRequest.valid && !quotaIssue && !needsReconciliation;
  const plan = useProjection(
    usablePlan ? JSON.stringify(planRequest.value) : null,
    projection,
    (signal) => {
      if (!planRequest.valid) throw planRequest.issue;
      if (!forecast.value) throw new Error("Complete the forecast first.");
      return projection.plan(planRequest.value, forecast.value, signal);
    },
    editing,
  );
  for (const result of [forecast, plan]) {
    if (result.path && result.error && !fieldIssues.has(result.path))
      fieldIssues.set(result.path, result.error);
  }

  const weights = draft.symbols.map(
    ({ weight }) => rawUnits(weight, 0, 10000).value,
  );
  const weightSum = weights.every((weight) => weight !== null && weight > 0)
    ? weights.reduce<number>((sum, weight) => sum + (weight ?? 0), 0)
    : 0;
  const affected = new Set(symbolTiersAffectedByGrid(draft));
  const everyGridPays =
    forecastRequest.valid && provesEveryGridPays(forecastRequest.value.model);
  const { columns, rows } = draft.paylines.dimensions;
  const dormantMode = draft.mode === "lines" ? "any-pays" : "lines";
  const dormantTiers = draft.symbols.flatMap((entry) =>
    entry.tiers[dormantMode]
      .filter(({ id }) => affected.has(id))
      .map(({ count }) => `${entry.name || entry.id} · ${count} matches`),
  );
  const dormantPaths =
    draft.mode === "any-pays" &&
    !validatePaylines(draft.paylines, SYMBOL_PAYLINE_BOUNDS).paths;
  const activeIssue = !forecastRequest.valid
    ? forecastRequest.issue.message
    : !planRequest.valid
      ? planRequest.issue.message
      : null;
  const problem =
    activeIssue || forecast.error || plan.error || plan.value?.issue;
  const stakes = draft.mode === "lines" ? draft.paylines.paths.length : 1;
  const stakeText = `${stakes} ${stakes === 1 ? "unit" : "units"} ${draft.mode === "lines" ? "at 1 per line" : "per grid"}`;

  useLayoutEffect(() => {
    const dialog = deleteDialog.current;
    if (deleting && dialog && !dialog.open) dialog.showModal();
    if (!deleting && dialog?.open) dialog.close();
  }, [deleting]);

  useLayoutEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  function settle(endEdit = false) {
    setEditing(false);
    if (endEdit) group.current = null;
  }

  function change(next: SymbolDraft, transaction?: string, history = true) {
    if (next === draft) return;
    if (history && (!transaction || transaction !== group.current))
      setPast((previous) => [...previous, draft]);
    group.current = transaction ?? null;
    setEditing(Boolean(transaction));
    onChange(next);
  }

  function undo() {
    const previous = past.at(-1);
    if (!previous) return;
    settle(true);
    setPast(past.slice(0, -1));
    onChange(previous);
  }

  function editGeometry(action: PaylineAction) {
    const result = editPaylines(
      { draft: draft.paylines, past: [] },
      action,
      SYMBOL_PAYLINE_BOUNDS,
    );
    if (result.history.draft !== draft.paylines)
      change(
        { ...draft, paylines: result.history.draft },
        undefined,
        action.type !== "select",
      );
  }

  function editSymbol(
    index: number,
    update: (entry: SymbolDraftEntry) => SymbolDraftEntry,
    transaction?: string,
  ) {
    change(
      {
        ...draft,
        symbols: draft.symbols.map((entry, position) =>
          position === index ? update(entry) : entry,
        ),
      },
      transaction,
    );
  }

  function editQuota(key: string, count: string, source: FieldSource) {
    if (draft.quotas.mode !== "explicit") return;
    change(
      {
        ...draft,
        quotas: {
          mode: "explicit",
          counts: draft.quotas.counts.map((entry) =>
            entry.key === key ? { key, count } : entry,
          ),
        },
      },
      `${source}:/quotas/${key}`,
    );
  }

  function undoSlider(path: string, restoreOpening: () => void) {
    if (group.current === "slider:" + path) undo();
    else restoreOpening();
  }

  function precise(
    path: string,
    label: string,
    value: string,
    write: (value: string, transaction: string) => void,
    options?: Pick<ComponentProps<typeof PreciseField>, "slider" | "inputMode">,
  ) {
    return (
      <PreciseField
        label={label}
        value={value}
        issue={fieldIssues.get(path)}
        {...options}
        onChange={(next, source) => write(next, `${source}:${path}`)}
        onSettle={settle}
        onUndoSlider={(opening) =>
          undoSlider(path, () => write(opening, `slider:${path}`))
        }
      />
    );
  }

  function addSymbol() {
    const names = new Set(draft.symbols.map((entry) => entry.name));
    let name = "New symbol";
    for (let suffix = 2; names.has(name); suffix++)
      name = `New symbol ${suffix}`;
    const next: SymbolDraftEntry = {
      id: "s-" + crypto.randomUUID().replaceAll("-", "").slice(0, 30),
      name,
      art: "diamond",
      weight: "10",
      tiers: { lines: [], "any-pays": [] },
    };
    setSelected(draft.symbols.length);
    change({ ...draft, symbols: [...draft.symbols, next] });
  }

  function closeDelete(remove: boolean) {
    deleteDialog.current?.close();
    setDeleting(false);
    if (remove) {
      change({
        ...draft,
        symbols: draft.symbols.filter(
          (_entry, index) => index !== selectedIndex,
        ),
      });
      addButton.current?.focus();
    } else {
      deleteTrigger.current?.focus();
    }
  }

  function reconcile() {
    if (forecast.value && draft.quotas.mode === "explicit")
      change({
        ...draft,
        quotas: {
          mode: "explicit",
          counts: explicitCounts(forecast.value, draft.quotas.counts),
        },
      });
  }

  function editQuotaMode(mode: "fitted" | "explicit") {
    if (mode === draft.quotas.mode) return;
    if (mode === "fitted") {
      change({ ...draft, quotas: { mode } });
      return;
    }
    if (!forecast.value) return;
    change({
      ...draft,
      quotas: {
        mode,
        counts: explicitCounts(
          forecast.value,
          plan.value?.counts.map(({ key, count }) => ({
            key,
            count: String(count),
          })) ?? [],
        ),
      },
    });
  }

  function apply() {
    if (
      usablePlan &&
      forecast.value &&
      plan.value &&
      !plan.value.issue &&
      !problem &&
      planRequest.valid
    ) {
      settle(true);
      setReview(false);
      onApply({
        draft,
        spec: planRequest.value,
        forecast: forecast.value,
        plan: plan.value,
      });
    }
  }

  return (
    <section className="symbol-editor" aria-labelledby={titleId}>
      <header className="symbol-header">
        <div>
          {sandbox && <small>Synthetic sandbox</small>}
          <h1 id={titleId}>Symbol editor</h1>
        </div>
        <div className="symbol-actions">
          <label className="symbol-field">
            Payout mode
            <select
              value={draft.mode}
              onChange={(event) => {
                const mode =
                  event.currentTarget.value === "lines" ? "lines" : "any-pays";
                if (mode !== draft.mode) change({ ...draft, mode });
              }}
            >
              <option value="lines">Lines</option>
              <option value="any-pays">Any Pays</option>
            </select>
          </label>
          <div>
            <small>Total stake</small>
            <p>
              <strong>{stakeText}</strong>
            </p>
          </div>
          <button type="button" disabled={!past.length} onClick={undo}>
            Undo
          </button>
        </div>
      </header>

      <div className="symbol-top">
        <section className="symbol-card" aria-labelledby={listId}>
          <div className="symbol-actions symbol-between">
            <h2 id={listId}>Symbols</h2>
            <button
              ref={addButton}
              type="button"
              disabled={draft.symbols.length >= 16}
              onClick={addSymbol}
            >
              Add symbol
            </button>
          </div>
          <ul className="symbol-list">
            {draft.symbols.map((entry, index) => {
              const path = `/model/symbols/${index}`;
              const name = entry.name || `Symbol ${index + 1}`;
              const chance = weights[index];
              return (
                <li key={`${index}:${entry.id}`}>
                  <button
                    className="symbol-select"
                    type="button"
                    aria-pressed={index === selectedIndex}
                    onClick={() => {
                      settle(true);
                      setSelected(index);
                    }}
                  >
                    <span className="symbol-art" aria-hidden="true">
                      {symbolArt(entry.art)}
                    </span>
                    <span>{name}</span>
                  </button>
                  {precise(
                    path + "/weight",
                    `${name} weight`,
                    entry.weight,
                    (value, transaction) =>
                      editSymbol(
                        index,
                        (current) => ({ ...current, weight: value }),
                        transaction,
                      ),
                    { inputMode: "numeric", slider: { min: 1, max: 10000 } },
                  )}
                  <span
                    className="symbol-chance"
                    aria-label={`${name} normalized chance`}
                  >
                    {weightSum && chance
                      ? percent((chance * 100) / weightSum)
                      : "—"}
                  </span>
                  {(fieldIssues.get(path + "/id") ||
                    (index !== selectedIndex &&
                      fieldIssues.get(path + "/name"))) && (
                    <small className="symbol-warning symbol-list-issue">
                      {fieldIssues.get(path + "/id") ??
                        fieldIssues.get(path + "/name")}
                    </small>
                  )}
                  {index !== selectedIndex &&
                    entry.tiers[draft.mode].some(
                      ({ id }, tier) =>
                        affected.has(id) ||
                        fieldIssues.has(`${path}/tiers/${tier}/count`) ||
                        fieldIssues.has(`${path}/tiers/${tier}/award`),
                    ) && (
                      <small className="symbol-warning symbol-list-issue">
                        Review this symbol’s {modes[draft.mode]} tiers.
                      </small>
                    )}
                </li>
              );
            })}
          </ul>
        </section>
        {symbol && (
          <section className="symbol-card" aria-label="Selected symbol">
            <div className="symbol-actions symbol-between">
              <h2>
                <span aria-hidden="true">{symbolArt(symbol.art)} </span>
                {symbol.name || "Unnamed symbol"}
              </h2>
              <button
                ref={deleteTrigger}
                type="button"
                disabled={draft.symbols.length <= 2}
                onClick={() => setDeleting(true)}
              >
                Delete symbol
              </button>
            </div>
            <div className="symbol-field-grid">
              {precise(
                `/model/symbols/${selectedIndex}/name`,
                "Symbol name",
                symbol.name,
                (name, transaction) =>
                  editSymbol(
                    selectedIndex,
                    (entry) => ({ ...entry, name }),
                    transaction,
                  ),
              )}
              <label className="symbol-field">
                Built-in art
                <select
                  value={symbol.art}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    editSymbol(selectedIndex, (entry) => ({
                      ...entry,
                      art: value,
                    }));
                  }}
                >
                  {!art.some(([id]) => id === symbol.art) && (
                    <option value={symbol.art}>{symbol.art}</option>
                  )}
                  {art.map(([id, icon]) => (
                    <option key={id} value={id}>
                      {icon} {id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <h3>{modes[draft.mode]} awards</h3>
            {!symbol.tiers[draft.mode].length && (
              <p>This symbol has no paying tier in {modes[draft.mode]}.</p>
            )}
            {symbol.tiers[draft.mode].map((tier, index) => {
              const path = `/model/symbols/${selectedIndex}/tiers/${index}`;
              function update(
                field: "count" | "award",
                text: string,
                transaction: string,
              ) {
                editSymbol(
                  selectedIndex,
                  (entry) => ({
                    ...entry,
                    tiers: {
                      ...entry.tiers,
                      [draft.mode]: entry.tiers[draft.mode].map(
                        (current, position) =>
                          position === index
                            ? { ...current, [field]: text }
                            : current,
                      ),
                    },
                  }),
                  transaction,
                );
              }
              return (
                <div className="symbol-tier" key={tier.id}>
                  {precise(
                    path + "/count",
                    `Tier ${index + 1} minimum count`,
                    tier.count,
                    (value, transaction) => update("count", value, transaction),
                    { inputMode: "numeric" },
                  )}
                  {precise(
                    path + "/award",
                    `Tier ${index + 1} award (× ${draft.mode === "lines" ? "per line" : "per grid"})`,
                    tier.award,
                    (value, transaction) => update("award", value, transaction),
                    { inputMode: "decimal" },
                  )}
                  <button
                    type="button"
                    aria-label={`Remove tier ${index + 1}`}
                    onClick={() =>
                      editSymbol(selectedIndex, (entry) => ({
                        ...entry,
                        tiers: {
                          ...entry.tiers,
                          [draft.mode]: entry.tiers[draft.mode].filter(
                            (_current, position) => position !== index,
                          ),
                        },
                      }))
                    }
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              disabled={symbol.tiers[draft.mode].length >= 38}
              onClick={() => {
                const count =
                  Number(symbol.tiers[draft.mode].at(-1)?.count ?? "2") + 1;
                const tier = {
                  id: crypto.randomUUID(),
                  count: String(count),
                  award: "",
                };
                editSymbol(selectedIndex, (entry) => ({
                  ...entry,
                  tiers: {
                    ...entry.tiers,
                    [draft.mode]: [...entry.tiers[draft.mode], tier],
                  },
                }));
              }}
            >
              Add tier
            </button>
          </section>
        )}
      </div>

      <details
        className="symbol-card symbol-geometry"
        onToggle={(event) => {
          if (event.currentTarget.open) setGeometryOpened(true);
        }}
      >
        <summary>
          Grid geometry · {columns}×{rows}
          {draft.mode === "lines"
            ? ` · ${draft.paylines.paths.length} lines`
            : ""}
        </summary>
        {geometryOpened &&
          (draft.mode === "lines" ? (
            <PaylineEditor
              draft={draft.paylines}
              bounds={SYMBOL_PAYLINE_BOUNDS}
              onAction={editGeometry}
            />
          ) : (
            <div className="payline-editor">
              <PaylineResizeControls
                dimensions={draft.paylines.dimensions}
                bounds={SYMBOL_PAYLINE_BOUNDS}
                mode="any-pays"
                onResize={(dimensions) =>
                  editGeometry({ type: "resize", mode: "any-pays", dimensions })
                }
              />
            </div>
          ))}
      </details>
      {(dormantPaths || dormantTiers.length > 0) && (
        <div className="symbol-card symbol-warning">
          {dormantPaths && (
            <p>Dormant Lines paths require repair when Lines is reactivated.</p>
          )}
          {dormantTiers.length > 0 && (
            <p>
              Dormant {modes[dormantMode]} tiers exceed the current geometry
              {" ("}
              {dormantTiers.join(", ")}
              {")."}
            </p>
          )}
        </div>
      )}

      <ExampleGrid forecast={forecast.value} draft={draft} />

      <section className="symbol-card" aria-label="Forecast and plan">
        <h2>Forecast and plan</h2>
        <div className="symbol-plan-fields">
          {planFields.map(([field, path, label, inputMode]) => (
            <div key={field}>
              {precise(
                path,
                label,
                draft[field],
                (value, transaction) =>
                  change({ ...draft, [field]: value }, transaction),
                { inputMode },
              )}
            </div>
          ))}
          <label className="symbol-field">
            Volatility
            <select
              value={draft.volatility}
              onChange={(event) => {
                const volatility = event.currentTarget.value;
                if (
                  volatility === "low" ||
                  volatility === "medium" ||
                  volatility === "high"
                )
                  change({ ...draft, volatility });
              }}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
        </div>
        <div role="status">
          {everyGridPays && (
            <p className="symbol-warning">
              Every grid pays. The combined losing counts cannot cover the grid,
              so a plan requesting losses cannot fill.
            </p>
          )}
          {forecast.pending ? (
            <p>Updating payout odds…</p>
          ) : plan.pending ? (
            <p>Updating projected plan…</p>
          ) : null}
          {problem && (
            <p className="symbol-warning" role="alert">
              {problem}
            </p>
          )}
          {forecast.retryAt !== undefined && (
            <RetryCalculation
              key={forecast.retryAt}
              at={forecast.retryAt}
              onRetry={forecast.retry}
            >
              Retry forecast
            </RetryCalculation>
          )}
          {plan.retryAt !== undefined && (
            <RetryCalculation
              key={plan.retryAt}
              at={plan.retryAt}
              onRetry={plan.retry}
            >
              Retry plan
            </RetryCalculation>
          )}
          {quotaIssue && (
            <p className="symbol-warning">
              Repair the marked explicit counts before applying.
            </p>
          )}
        </div>
        {displayedForecast && (
          <ForecastPanel
            forecast={displayedForecast}
            fresh={Boolean(forecast.value)}
            baseline={forecast.baseline}
            plan={plan.value}
            initialPlan={plan.baseline}
            draft={draft}
            added={reconciliation.added}
            removed={reconciliation.removed}
            duplicate={reconciliation.duplicate}
            onReconcile={reconcile}
            onQuotaMode={editQuotaMode}
            onCount={editQuota}
            onUndoSlider={(key, opening) =>
              undoSlider(`/quotas/${key}`, () =>
                editQuota(key, opening, "slider"),
              )
            }
            onSettle={settle}
          />
        )}
      </section>

      <footer className="symbol-card">
        {review && (
          <>
            <h2 ref={reviewHeading} tabIndex={-1}>
              Review changes
            </h2>
            <p>
              {modes[draft.mode]} · {columns}×{rows} · {stakeText} ·{" "}
              {draft.symbols.length} symbols · {draft.quotas.mode} counts
            </p>
            {plan.value && !plan.value.issue && (
              <p>
                {plan.value.label} · {percent(plan.value.projectedRtp)} retained
                RTP · {percent(plan.value.projectedHits)} retained hits
              </p>
            )}
            {(!usablePlan || problem) && (
              <p className="symbol-warning">
                Correct the highlighted fields and plan issues above. Your draft
                remains editable.
              </p>
            )}
          </>
        )}
        <div className="symbol-actions">
          {review ? (
            <>
              <button
                type="button"
                className="symbol-primary"
                disabled={!usablePlan || !plan.value || Boolean(problem)}
                onClick={apply}
              >
                Apply
              </button>
              <button type="button" onClick={() => setReview(false)}>
                Back to editing
              </button>
            </>
          ) : (
            <button
              type="button"
              className="symbol-primary"
              onClick={() => {
                settle(true);
                setReview(true);
              }}
            >
              Review
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              settle(true);
              setPast([]);
              setReview(false);
              onCancel();
            }}
          >
            Cancel
          </button>
        </div>
      </footer>

      <dialog
        ref={deleteDialog}
        aria-labelledby={deleteId}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          closeDelete(false);
        }}
        onCancel={(event) => {
          event.preventDefault();
          closeDelete(false);
        }}
      >
        {symbol && (
          <>
            <h2 id={deleteId}>Delete {symbol.name || "symbol"}?</h2>
            <p>
              Remove this symbol and its weight from both modes. Its{" "}
              {symbol.tiers.lines.length} Lines tiers and{" "}
              {symbol.tiers["any-pays"].length} Any Pays tiers will be removed.
              Remaining chances are recalculated, and payout counts may need
              reconciliation.
            </p>
            <div className="symbol-actions">
              <button
                type="button"
                autoFocus
                onClick={() => closeDelete(false)}
              >
                Keep symbol
              </button>
              <button type="button" onClick={() => closeDelete(true)}>
                Confirm delete
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
