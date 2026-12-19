import { useMemo, useRef, useState, type CSSProperties } from "react";
import { useStudioValue } from "../model/draft";
import type { StudioSelection } from "../model/draft";
import { StageInspector } from "../stage-kit/inspector-slot";
import { draftDimensions } from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import { ModeInheritanceBar } from "../stage-kit/mode-inheritance-bar";
import {
  editModeSection,
  effectiveModeId,
  modeEditLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import { PaytableStageInspector } from "./paytable-inspector";
import {
  applyPayRow,
  payKey,
  payRowIssues,
  progressions,
  proposePayRow,
  readPayCell,
} from "../model/paytable-model";
import type { PayPolicy, Progression } from "../model/paytable-model";
import type { EditorProps } from "../model/registry";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import "./paytable.css";

const marks: Record<PayPolicy, string> = {
  Auto: "",
  Locked: "◆",
  Bounded: "↔",
  Preferred: "★",
  Disabled: "–",
};

export function paySelection(selected: StudioSelection | null) {
  if (selected?.kind !== "paytable") return;
  const [symbolId, count] = selected.id.split(":");
  if (symbolId && /^[1-8]$/u.test(count ?? ""))
    return { symbolId, count: Number(count) };
}

function display(amount: string | undefined) {
  return amount === undefined ? "—" : `${amount}×`;
}

function Curve({
  symbol,
  counts,
  current,
  proposed,
  selected,
}: {
  symbol: LinesSymbol;
  counts: readonly number[];
  current: readonly (string | undefined)[];
  proposed: ReadonlyMap<number, string> | undefined;
  selected: number;
}) {
  const next = counts.map(
    (count, index) => proposed?.get(count) ?? current[index],
  );
  const toNumber = (amount: string) => {
    const [numerator, denominator = "1"] = amount.split("/");
    return Number(numerator) / Number(denominator);
  };
  const max = Math.max(
    0.1,
    ...[...current, ...next].map((amount) => toNumber(amount ?? "0")),
  );
  const x = (index: number) =>
    counts.length <= 1
      ? 165
      : 28 + (index * 274) / Math.max(1, counts.length - 1);
  const y = (amount: string) => 79 - (56 * toNumber(amount)) / max;
  const points = (row: typeof current) =>
    row
      .flatMap((amount, index) =>
        amount === undefined ? [] : [`${x(index)},${y(amount)}`],
      )
      .join(" ");
  const compact = counts.length >= 6;
  return (
    <svg className="studio-pay-curve" viewBox="0 0 330 102" aria-hidden="true">
      <path
        d="M28 79H302M28 51H302M28 23H302"
        fill="none"
        stroke="#354253"
        strokeDasharray="4 5"
      />
      {proposed && (
        <polyline
          points={points(current)}
          fill="none"
          stroke="#abb5c9"
          strokeWidth="2"
          strokeDasharray="4 4"
        />
      )}
      <polyline
        points={points(next)}
        fill="none"
        stroke={symbol.color}
        strokeWidth="2.5"
      />
      {counts.map((count, index) => {
        const amount = next[index];
        return (
          <g
            key={count}
            transform={`translate(${x(index)} 0)`}
            textAnchor="middle"
            fontSize={compact ? "10" : "11"}
          >
            {amount !== undefined && (
              <>
                <circle
                  cy={y(amount)}
                  r={count === selected ? 5 : 3.5}
                  fill={symbol.color}
                />
                <text y={y(amount) - 10} fill="#f2f6ff">
                  {display(amount)}
                </text>
              </>
            )}
            <text y="99" fill="#9db1c7">
              {count}×
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function Paytable({
  draft,
  inspect,
  openStage,
  available,
}: EditorProps<LinesDraft>) {
  const { id, value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    rootValue,
    effectiveModeId(rootValue, storedMode),
  );
  const value = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.paytable;
  const selected = useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const [preview, setPreview] = useState<{
    revision: number;
    modeId: string;
    selection: StudioSelection | null;
    shape: Progression;
  }>();
  const [applyError, setApplyError] = useState("");
  const shapes = useRef<HTMLDivElement>(null);
  const issues = useMemo(() => payRowIssues(value), [value]);
  const selection = paySelection(selected);
  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const symbol =
    symbols.find(({ id }) => id === (selection?.symbolId ?? selected?.id)) ??
    symbols[0];
  const dimensions = draftDimensions(value);
  const reels = dimensions.reels;
  const lowCounts = new Set([
    ...value.awards.map(({ count }) => count),
    ...(value.paytable?.rules.map(({ count }) => count) ?? []),
  ]);
  const defaultMinCount = reels <= 3 ? Math.min(2, reels) : 3;
  const counts = Array.from({ length: reels }, (_, index) => index + 1).filter(
    (count) => count >= defaultMinCount || lowCounts.has(count),
  );
  const shape =
    !readOnly &&
    preview?.revision === id &&
    preview.modeId === resolved.modeId &&
    preview.selection === selected
      ? preview.shape
      : undefined;
  const result =
    shape && symbol ? proposePayRow(value, symbol, shape) : undefined;
  const proposed = result?.values;
  const otherIssues = [...issues].filter(
    ([rowId]) => !shape || rowId !== symbol?.id,
  );
  const activeCount =
    selection && selection.count <= reels ? selection.count : reels;

  function pick(symbolId: string, count: number) {
    setPreview(undefined);
    setApplyError("");
    inspect({ kind: "paytable", id: payKey({ symbolId, count }) });
  }

  function closePreview() {
    shapes.current
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus();
    setPreview(undefined);
    setApplyError("");
  }

  function apply() {
    if (
      readOnly ||
      !symbol ||
      !proposed?.size ||
      draft.pending.get() ||
      draft.revision.get().id !== id
    )
      return;
    try {
      draft.edit(
        modeEditLabel(
          rootValue,
          resolved.modeId,
          `Fit ${symbol.name} paytable row`,
        ),
        (current) =>
          editModeSection(current, resolved.modeId, "paytable", (modeDraft) =>
            applyPayRow(modeDraft, symbol.id, proposed),
          ),
      );
      closePreview();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setApplyError(error.message);
    }
  }

  return (
    <>
      <StageInspector title="Inspector">
        <PaytableStageInspector
          draft={draft}
          openStage={openStage}
          available={available}
          resolved={resolved}
          symbol={symbol}
          count={activeCount}
        />
      </StageInspector>
      <section className="studio-preview-card studio-paytable">
        <ModeInheritanceBar
          draft={draft}
          resolved={resolved}
          section="paytable"
          onTransition={() => {
            setPreview(undefined);
            setApplyError("");
          }}
        />
        <div className="studio-pay-header">
          <h2>Paytable</h2>
          <small>× base wager</small>
        </div>
        <div
          className="studio-pay-matrix"
          data-tour="paytable-matrix"
          data-dense={counts.length >= 4 ? "true" : undefined}
          style={{ "--pay-cols": counts.length } as CSSProperties}
        >
          <table aria-label="Paytable">
            <thead>
              <tr>
                <th scope="col">Symbol</th>
                {counts.map((count) => (
                  <th key={count} scope="col">
                    {count} matches
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {symbols.map((row) => (
                <tr key={row.id} data-selected={row === symbol}>
                  <th scope="row">
                    <button
                      type="button"
                      onClick={() => pick(row.id, activeCount)}
                      disabled={pending}
                    >
                      <SymbolGlyph symbol={row} /> <span>{row.name}</span>
                    </button>
                  </th>
                  {counts.map((count) => {
                    const { amount, policy } = readPayCell(value, {
                      symbolId: row.id,
                      count,
                    });
                    const next =
                      row === symbol ? proposed?.get(count) : undefined;
                    return (
                      <td key={count}>
                        <button
                          type="button"
                          data-tour="paytable-cell"
                          aria-label={`${row.name}, ${count} matches, ${display(amount)}, ${policy}${next ? `, proposed ${next}×` : ""}`}
                          aria-pressed={row === symbol && count === activeCount}
                          data-proposed={next !== undefined}
                          disabled={pending}
                          onClick={() => pick(row.id, count)}
                        >
                          {policy !== "Auto" && policy !== "Disabled" && (
                            <span data-policy={policy}>{marks[policy]}</span>
                          )}
                          {display(next ?? amount)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="studio-pay-legend" aria-label="Award policy legend">
          {(["Locked", "Bounded", "Preferred", "Disabled"] as const).map(
            (policy) => (
              <span key={policy}>
                <span data-policy={policy}>{marks[policy]}</span> {policy}
              </span>
            ),
          )}
        </div>
        {otherIssues.length > 0 && (
          <ul
            className="studio-pay-issues"
            aria-label="Paytable progression issues"
          >
            {otherIssues.map(([rowId, error]) => (
              <li key={rowId}>{error}</li>
            ))}
          </ul>
        )}
        {symbol && (
          <section className="studio-pay-progression">
            <div className="studio-pay-progression-header">
              <h3>{symbol.name} progression</h3>
              <small>{shape ? "Dashed = current" : "Row suggestions"}</small>
            </div>
            <div
              className="studio-pay-progression-tabs"
              role="group"
              ref={shapes}
              aria-label="Progression shapes"
            >
              {progressions.map((option) => (
                <button
                  key={option}
                  type="button"
                  disabled={readOnly || pending}
                  aria-pressed={shape === option}
                  onClick={() => {
                    if (readOnly) return;
                    setApplyError("");
                    setPreview({
                      revision: id,
                      modeId: resolved.modeId,
                      selection: selected,
                      shape: option,
                    });
                  }}
                >
                  {option}
                </button>
              ))}
            </div>
            <Curve
              symbol={symbol}
              counts={counts}
              current={counts.map(
                (count) =>
                  readPayCell(value, { symbolId: symbol.id, count }).amount,
              )}
              proposed={proposed}
              selected={activeCount}
            />
            {shape ? (
              <div className="studio-pay-pending">
                {result?.error && <p role="alert">{result.error}</p>}
                {applyError && <p role="alert">{applyError}</p>}
                {result?.tied && (
                  <p className="studio-symbol-note">
                    Existing equal awards are kept tied. Clear “Keep equal
                    awards tied” in the Inspector to let that award move within
                    match and tier order.
                  </p>
                )}
                <div className="studio-pay-pending-row">
                  <small aria-live="polite">
                    {proposed?.size
                      ? `${proposed.size} of ${counts.length} would change`
                      : "No awards would change."}
                  </small>
                  <div className="studio-pay-pending-actions">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={closePreview}
                    >
                      Cancel preview
                    </button>
                    <button
                      type="button"
                      className="studio-preview-primary"
                      disabled={!proposed?.size || pending}
                      onClick={apply}
                    >
                      Apply row
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <small className="studio-pay-note">
                Choose a shape to preview this row with its locks, bounds and
                tier order.
              </small>
            )}
          </section>
        )}
      </section>
    </>
  );
}
