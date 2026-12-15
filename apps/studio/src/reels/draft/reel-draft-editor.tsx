import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { PaylineResizeControls } from "../../symbols/paylines/payline-editor";
import type { GridDimensions } from "../../symbols/paylines/payline-draft";
import {
  captureValidation,
  commitDraft,
  draftForecast,
  draftRunSpec,
  proposeResize,
  redoDraft,
  REEL_BOUNDS,
  undoDraft,
} from "./draft";
import type { DraftHistory, RawReelDraft } from "./draft";
import { ForecastCard, ForecastChange, percent } from "./forecast-view";
import type { ForecastSnapshot } from "./forecast-view";
import {
  forecastIdentityInput,
  planIdentityInput,
  sameReelForecast,
} from "./identity";
import { ReelAuthoring, ReelSymbols } from "./reel-authoring";
import { useReelRequest } from "./use-reel-request";
import { readReelForecast, readReelPlan, reelSupply } from "./wire";
import type { ReelClient, ReelForecast, ReelPlan, ReelRunSpec } from "./wire";
import "./reel-draft.css";

export interface AppliedReelDraft {
  readonly draft: RawReelDraft;
  readonly spec: ReelRunSpec;
  readonly forecast: ReelForecast;
  readonly plan?: ReelPlan;
}

interface ReelDraftEditorProps {
  embedded?: boolean;
  initial: RawReelDraft;
  initialEditor?: RawReelDraft;
  initialForecast: ReelForecast;
  client: ReelClient;
  scenarioControl?: ReactNode;
  initialSource?: string;
  fixtureExplicitSupply?: boolean;
  onDraftChange?: (draft: RawReelDraft) => void;
  onApply?: (application: AppliedReelDraft) => void;
}

export function ReelDraftEditor({
  embedded = false,
  initial,
  initialEditor = initial,
  initialForecast,
  client,
  scenarioControl,
  initialSource = "Opening draft",
  fixtureExplicitSupply = false,
  onDraftChange,
  onApply,
}: ReelDraftEditorProps) {
  const [history, setHistory] = useState<DraftHistory>({
    past: [],
    present: initialEditor,
    future: [],
  });
  const [isOpen, setIsOpen] = useState(true);
  const [proposal, setProposal] = useState<RawReelDraft>();
  const [notice, setNotice] = useState("");
  const [applied, setApplied] = useState<ForecastSnapshot>(() => ({
    identity: forecastIdentityInput(draftForecast(initial)),
    forecast: initialForecast,
    source: `Last applied · ${initialSource}`,
  }));
  const [pinned, setPinned] = useState<ForecastSnapshot>();
  const draft = history.present;
  const baseline = pinned ?? applied;
  const reportDraft = useEffectEvent((draft: RawReelDraft) =>
    onDraftChange?.(draft),
  );
  useEffect(() => reportDraft(draft), [draft]);

  const validation = useMemo(
    () =>
      captureValidation(() => {
        const request = draftForecast(draft);
        return { request, identity: forecastIdentityInput(request) };
      }),
    [draft],
  );
  const valid = validation.value;
  const reply = useReelRequest(
    isOpen ? valid?.identity : undefined,
    async (signal) => {
      if (!valid) throw new Error("Correct the draft fields.");
      return readReelForecast(
        await client.forecast(valid.request, signal),
        valid.request,
      );
    },
  );
  const forecast = reply.status === "ready" ? reply.value : undefined;
  const current =
    valid && forecast
      ? {
          identity: valid.identity,
          forecast,
          source: "Current strip order and rules",
        }
      : undefined;

  const currentKeys = forecast?.entries.map(({ key }) => key) ?? [];
  const confirmedKeys =
    draft.reconciledKeys ?? applied.forecast.entries.map(({ key }) => key);
  const priorKeys =
    draft.quotaMode === "explicit" && !draft.originalVariant
      ? draft.quotas.map(({ key }) => key)
      : confirmedKeys;
  const added = currentKeys.filter((key) => !priorKeys.includes(key));
  const removed = priorKeys.filter((key) => !currentKeys.includes(key));
  const needsReconciliation =
    forecast !== undefined && (added.length > 0 || removed.length > 0);
  const specResult = useMemo(
    () =>
      valid
        ? captureValidation(() => draftRunSpec(draft, valid.request))
        : undefined,
    [draft, valid],
  );
  const spec = specResult?.value;
  const changedBasis = Boolean(spec && draft.originalVariant && !spec.fitBasis);
  const explicitFixtureOnly =
    fixtureExplicitSupply && spec?.quotas.mode === "explicit" && !spec.fitBasis;
  const planKey =
    isOpen &&
    spec &&
    forecast &&
    !needsReconciliation &&
    !changedBasis &&
    !explicitFixtureOnly
      ? planIdentityInput(spec)
      : undefined;
  const planReply = useReelRequest(planKey, async (signal) => {
    if (!spec || !forecast) throw new Error("Correct the run settings.");
    const result = readReelPlan(await client.plan(spec, signal), spec);
    if (!sameReelForecast(result.forecast, forecast))
      throw new Error(
        "The plan forecast differs from the current draft forecast.",
      );
    return result;
  });
  const plan = planReply.status === "ready" ? planReply.value : undefined;
  const supply =
    spec && forecast && spec.quotas.mode === "explicit"
      ? reelSupply(forecast, spec.quotas.counts, spec.budget)
      : undefined;
  const canApply = Boolean(
    current &&
    spec &&
    !needsReconciliation &&
    !changedBasis &&
    (plan ||
      (explicitFixtureOnly && supply && supply.unsupported.length === 0)),
  );

  function update(next: RawReelDraft) {
    setHistory((previous) => commitDraft(previous, next));
    setNotice("");
  }

  function stage(dimensions: GridDimensions) {
    const next = proposeResize(draft, dimensions);
    if (next !== draft) setProposal(next);
  }

  function reconcile(mode: RawReelDraft["quotaMode"] = draft.quotaMode) {
    const { originalVariant, ...next } = draft;
    const previous = new Map(
      (draft.quotaMode === "explicit"
        ? draft.quotas
        : (plan?.quotas ?? [])
      ).map(({ key, count }) => [key, String(count)]),
    );
    update({
      ...next,
      quotaMode: mode,
      reconciledKeys: currentKeys,
      quotas:
        mode === "explicit"
          ? currentKeys.map((key) => ({ key, count: previous.get(key) ?? "0" }))
          : [],
    });
    if (originalVariant) setNotice("The draft now uses its own quota basis.");
  }

  function apply() {
    if (!current || !spec || !canApply) return;
    setApplied({ ...current, source: "Last applied · editor draft" });
    onApply?.({
      draft,
      spec,
      forecast: current.forecast,
      ...(plan && { plan }),
    });
    setNotice("Draft applied.");
  }

  const pendingForecast = validation.error
    ? "Correct the draft to refresh the forecast."
    : reply.status === "error"
      ? reply.message
      : "Calculating the current forecast…";
  const symbolIssue =
    validation.error !== undefined &&
    validation.path.startsWith("/model/symbols")
      ? { message: validation.error, path: validation.path }
      : undefined;
  return (
    <div className="reel-draft">
      <header className="reel-draft-header">
        <div>
          {embedded ? <h3>Reel strips</h3> : <h1>Reel strips</h1>}
          {scenarioControl}
        </div>
        <div className="reel-draft-actions">
          {isOpen && (
            <>
              <button
                type="button"
                disabled={!history.past.length || Boolean(proposal)}
                onClick={() => {
                  setHistory(undoDraft);
                  setNotice("Undid draft edit.");
                }}
              >
                Undo
              </button>
              <button
                type="button"
                disabled={!history.future.length || Boolean(proposal)}
                onClick={() => {
                  setHistory(redoDraft);
                  setNotice("Redid draft edit.");
                }}
              >
                Redo
              </button>
              <button
                className="reel-draft-primary"
                type="button"
                disabled={!canApply || Boolean(proposal)}
                onClick={apply}
              >
                Apply draft
              </button>
            </>
          )}
          <button type="button" onClick={() => setIsOpen(!isOpen)}>
            {isOpen ? "Close editor" : "Reopen editor"}
          </button>
        </div>
      </header>
      {notice && (
        <p role="status" className="reel-draft-notice">
          {notice}
        </p>
      )}
      {isOpen &&
        (proposal ? (
          <ResizeProposal
            previous={draft}
            proposal={proposal}
            onChange={setProposal}
            onCancel={() => {
              setProposal(undefined);
              setNotice("Resize canceled.");
            }}
            onApply={() => {
              update(proposal);
              setProposal(undefined);
              setNotice("Resize applied to the draft.");
            }}
          />
        ) : (
          <>
            <section
              className="reel-draft-card reel-draft-mode"
              aria-label="Reel geometry and rules"
            >
              <label>
                Award mode
                <select
                  value={draft.mode}
                  onChange={(event) => {
                    const mode = event.currentTarget.value;
                    if (mode === "lines" || mode === "any")
                      update({ ...draft, mode });
                  }}
                >
                  <option value="lines">Lines</option>
                  <option value="any">Any Pays</option>
                </select>
              </label>
              <PaylineResizeControls
                dimensions={draft.lines.dimensions}
                bounds={REEL_BOUNDS}
                mode={draft.mode === "lines" ? "lines" : "any-pays"}
                onResize={stage}
              />
            </section>
            {validation.error && !symbolIssue && (
              <p role="alert" className="reel-draft-error">
                {validation.error}
              </p>
            )}
            <ReelAuthoring
              draft={draft}
              model={valid?.request.model}
              onChange={update}
            />
            <section
              className="reel-draft-comparison"
              aria-label="Forecast comparison"
            >
              <div className="reel-draft-toolbar">
                <h2>Forecast comparison</h2>
                <div className="reel-draft-actions">
                  <button
                    type="button"
                    disabled={!current}
                    onClick={() => {
                      if (current)
                        setPinned({
                          ...current,
                          source: "Pinned · previous draft",
                        });
                    }}
                  >
                    Pin current forecast
                  </button>
                  {pinned && (
                    <button type="button" onClick={() => setPinned(undefined)}>
                      Use last applied
                    </button>
                  )}
                </div>
              </div>
              <div className="reel-draft-forecast-columns">
                <ForecastCard
                  title="Baseline forecast"
                  snapshot={baseline}
                  pending=""
                />
                <ForecastCard
                  title="Current draft forecast"
                  snapshot={current}
                  pending={pendingForecast}
                />
              </div>
              {current && (
                <ForecastChange
                  baseline={baseline.forecast}
                  current={current.forecast}
                />
              )}
            </section>
            <ReelSymbols draft={draft} onChange={update} issue={symbolIssue} />
            <QuotaControls
              draft={draft}
              onChange={update}
              forecast={forecast}
              plan={plan}
              spec={spec}
              error={specResult?.error}
              planMessage={
                planReply.status === "error"
                  ? planReply.message
                  : planReply.status === "pending"
                    ? "Calculating the draft plan…"
                    : undefined
              }
              added={added}
              removed={removed}
              needsReconciliation={needsReconciliation}
              changedBasis={changedBasis}
              supply={supply}
              fixtureSupply={explicitFixtureOnly}
              reconcile={reconcile}
            />
          </>
        ))}
    </div>
  );
}

function ResizeProposal({
  previous,
  proposal,
  onChange,
  onApply,
  onCancel,
}: {
  previous: RawReelDraft;
  proposal: RawReelDraft;
  onChange: (draft: RawReelDraft) => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  const { columns, rows } = proposal.lines.dimensions;
  const oldColumns = previous.lines.dimensions.columns;
  const short = proposal.strips.flatMap((strip, index) =>
    strip.length < rows ? [index + 1] : [],
  );
  const validation = captureValidation(() => draftForecast(proposal));
  return (
    <section className="reel-draft-proposal" aria-label="Proposed resize">
      <div className="reel-draft-card">
        <div className="reel-draft-toolbar">
          <h2>
            Proposed resize to {columns}×{rows}
          </h2>
          <div className="reel-draft-actions">
            <button type="button" onClick={onCancel}>
              Cancel resize
            </button>
            <button
              type="button"
              className="reel-draft-primary"
              disabled={!validation.value}
              onClick={onApply}
            >
              Apply resize
            </button>
          </div>
        </div>
        {columns > oldColumns && (
          <p>
            Copied reel {oldColumns} into proposed{" "}
            {columns - oldColumns === 1 ? "reel" : "reels"}{" "}
            {Array.from(
              { length: columns - oldColumns },
              (_, i) => oldColumns + i + 1,
            ).join(", ")}
            . Edit the copies before applying.
          </p>
        )}
        {columns < oldColumns && (
          <p>
            Remove rightmost {oldColumns - columns === 1 ? "reel" : "reels"}{" "}
            {Array.from(
              { length: oldColumns - columns },
              (_, i) => columns + i + 1,
            ).join(", ")}
            . Undo restores their stop order.
          </p>
        )}
        {short.length > 0 && (
          <p className="reel-draft-error">
            Add stops on {short.length === 1 ? "reel" : "reels"}{" "}
            {short.join(", ")}. Each reel needs at least {rows} stops.
          </p>
        )}
        {validation.error && (
          <p className="reel-draft-error" role="alert">
            {validation.error}
          </p>
        )}
      </div>
      <ReelAuthoring draft={proposal} proposed onChange={onChange} />
      <ReelSymbols draft={proposal} onChange={onChange} />
    </section>
  );
}

interface QuotaProps {
  draft: RawReelDraft;
  onChange: (draft: RawReelDraft) => void;
  forecast: ReelForecast | undefined;
  plan: ReelPlan | undefined;
  spec: ReelRunSpec | undefined;
  error: string | undefined;
  planMessage: string | undefined;
  added: readonly string[];
  removed: readonly string[];
  needsReconciliation: boolean;
  changedBasis: boolean;
  supply: ReturnType<typeof reelSupply> | undefined;
  fixtureSupply: boolean;
  reconcile: (mode?: RawReelDraft["quotaMode"]) => void;
}

const runFields = [
  ["seed", "Start seed"],
  ["budget", "Draw budget"],
  ["poolSize", "Pool size"],
  ["rtp", "Target RTP (%)"],
  ["hit", "Target hit rate (%)"],
] as const;

function QuotaControls({
  draft,
  onChange,
  forecast,
  plan,
  spec,
  error,
  planMessage,
  added,
  removed,
  needsReconciliation,
  changedBasis,
  supply,
  fixtureSupply,
  reconcile,
}: QuotaProps) {
  return (
    <section className="reel-draft-card" aria-label="Quotas and supply">
      <h2>Quotas and supply</h2>
      <div className="reel-draft-fields">
        {runFields.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              inputMode={key === "rtp" || key === "hit" ? "decimal" : "numeric"}
              value={draft[key]}
              onChange={(event) =>
                onChange({ ...draft, [key]: event.currentTarget.value })
              }
            />
          </label>
        ))}
        <label>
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
                onChange({ ...draft, volatility });
            }}
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>
        <label>
          Quota mode
          <select
            value={draft.quotaMode}
            onChange={(event) => {
              const mode = event.currentTarget.value;
              if (mode === "explicit" || mode === "fitted") reconcile(mode);
            }}
            disabled={!forecast}
          >
            <option value="fitted">Fitted</option>
            <option value="explicit">Explicit</option>
          </select>
        </label>
      </div>
      {forecast && (needsReconciliation || changedBasis) && (
        <div className="reel-draft-reconcile">
          <p role="status">
            {changedBasis
              ? "This edit needs a fresh quota basis."
              : "The exact payout keys changed."}
          </p>
          {added.length > 0 && (
            <p>Add quotas at zero for {added.join(", ")}.</p>
          )}
          {removed.length > 0 && (
            <p>
              Remove quotas for{" "}
              {removed
                .map((key) => {
                  const count = draft.quotas.find(
                    (quota) => quota.key === key,
                  )?.count;
                  return count && count !== "0" ? `${key} (${count})` : key;
                })
                .join(", ")}
              .
            </p>
          )}
          <button type="button" onClick={() => reconcile()}>
            Reconcile payout keys
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="reel-draft-error">
          {error}
        </p>
      )}
      {planMessage && <p role="status">{planMessage}</p>}
      {fixtureSupply && (
        <p className="reel-draft-muted">
          Fixture supply uses the entered quotas and current forecast.
        </p>
      )}
      {draft.quotaMode === "explicit" && draft.quotas.length > 0 && (
        <div className="reel-draft-quota-grid">
          {draft.quotas.map(({ key, count }, index) => (
            <label key={key}>
              Quota {key}
              <input
                inputMode="numeric"
                value={count}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  onChange({
                    ...draft,
                    quotas: draft.quotas.map((quota, row) =>
                      row === index ? { key, count: value } : quota,
                    ),
                  });
                }}
              />
            </label>
          ))}
        </div>
      )}
      {plan && (
        <p>
          Projected retained RTP{" "}
          {plan.projected.rtpPercent ? percent(plan.projected.rtpPercent) : "—"}{" "}
          · Hit rate{" "}
          {plan.projected.hitPercent ? percent(plan.projected.hitPercent) : "—"}
          .
        </p>
      )}
      {draft.quotaMode === "fitted" && plan && (
        <p>
          Funded quotas{" "}
          {plan.quotas
            .filter(({ count }) => count > 0)
            .map(({ key, count }) => `${key}× · ${count}`)
            .join(", ")}
          .
        </p>
      )}
      {forecast && spec && !needsReconciliation && !changedBasis && (
        <SupplySummary
          forecast={forecast}
          budget={spec.budget}
          supply={
            supply ??
            (plan ? reelSupply(forecast, plan.quotas, spec.budget) : undefined)
          }
          poolSize={spec.poolSize}
        />
      )}
    </section>
  );
}

function SupplySummary({
  forecast,
  budget,
  supply,
  poolSize,
}: {
  forecast: ReelForecast;
  budget: number;
  supply: ReturnType<typeof reelSupply> | undefined;
  poolSize: number;
}) {
  if (!supply) return null;
  if (supply.unsupported.length > 0)
    return (
      <p role="alert" className="reel-draft-error">
        Positive quotas have{" "}
        {forecast.method === "exact" ? "impossible" : "unseen"} payouts at{" "}
        {supply.unsupported.join(", ")}.
      </p>
    );
  return (
    <p>
      {forecast.method === "estimated" ? "Sampled supply" : "Supply estimate"} ·{" "}
      {supply.estimatedDraws} draws needed · {supply.limitingKey}× limits supply
      · {supply.projectedFill}/{poolSize} projected filled after {budget} draws.
    </p>
  );
}
