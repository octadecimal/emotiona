import { useMemo, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { fitSession } from "./fit-session";
import { fitBlockReason } from "./fit-settings";
import { useStudioSelector, useStudioValue } from "./draft";
import type { StudioSelection } from "./draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import {
  applyPayRow,
  defaultIncrement,
  payKey,
  payRowIssues,
  progressions,
  proposePayRow,
  readPayCell,
  setDefaultIncrement,
} from "./paytable-model";
import type { PayPolicy, Progression } from "./paytable-model";
import type { EditorProps } from "./registry";
import { SymbolGlyph } from "./symbol-glyph";
import "./paytable.css";

const marks: Record<PayPolicy, string> = {
  Auto: "",
  Locked: "◆",
  Bounded: "↔",
  Preferred: "★",
  Disabled: "–",
};

type Draft = EditorProps<LinesDraft>["draft"];

export function paySelection(selected: StudioSelection | null) {
  if (selected?.kind !== "paytable") return;
  const [symbolId, count] = selected.id.split(":");
  if (symbolId && /^[1-5]$/u.test(count ?? ""))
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
  const x = (index: number) => 36 + (index * 258) / (counts.length - 1);
  const y = (amount: string) => 79 - (53 * toNumber(amount)) / max;
  const points = (row: typeof current) =>
    row
      .flatMap((amount, index) =>
        amount === undefined ? [] : [`${x(index)},${y(amount)}`],
      )
      .join(" ");
  return (
    <svg className="studio-pay-curve" viewBox="0 0 330 103" aria-hidden="true">
      <path
        d="M36 79H294M36 52H294M36 26H294"
        fill="none"
        stroke="#4b6075"
        strokeDasharray="4 5"
      />
      {proposed && (
        <polyline
          points={points(current)}
          fill="none"
          stroke="#aab9cd"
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
            fontSize="10"
          >
            {amount !== undefined && (
              <>
                <circle
                  cy={y(amount)}
                  r={count === selected ? 4.5 : 3}
                  fill={symbol.color}
                />
                <text y={y(amount) - 9} fill="#f2f6ff">
                  {display(amount)}
                </text>
              </>
            )}
            <text y="98" fill="#aab9cd">
              {count} matches
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function DefaultIncrement({
  draft,
  initial,
  restoreFocus,
}: {
  draft: Draft;
  initial: string;
  restoreFocus: RefObject<boolean>;
}) {
  const pending = useStudioValue(draft.pending);
  const [input, setInput] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  function resetInput() {
    setInput(initial);
    setEditing(false);
    setError("");
  }
  function reset() {
    restoreFocus.current = true;
    resetInput();
    draft.setPending(false);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      draft.edit("Set default pay increment", (value) =>
        setDefaultIncrement(value, input),
      );
      reset();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setError(error.message);
    }
  }
  return (
    <form className="studio-pay-default studio-symbol-form" onSubmit={submit}>
      <label>
        Default increment ×
        <input
          ref={(element) => {
            if (element && restoreFocus.current) {
              element.focus();
              restoreFocus.current = false;
            }
          }}
          inputMode="decimal"
          value={input}
          disabled={pending && !editing}
          onChange={(event) => {
            setInput(event.currentTarget.value);
            setEditing(true);
            draft.setPending(true, "game", resetInput);
          }}
        />
      </label>
      {editing && (
        <div className="studio-preview-actions">
          <button type="submit">Set increment</button>
          <button type="button" onClick={reset}>
            Cancel increment
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function Paytable({
  draft,
  inspect,
  openStage,
  available,
}: EditorProps<LinesDraft>) {
  const { id, value } = useStudioValue(draft.revision);
  const selected = useStudioValue(draft.selection);
  const pending = useStudioValue(draft.pending);
  const fit = fitSession(draft);
  const searching = useStudioSelector(
    fit.state,
    (state) => state.kind === "running",
  );
  const [preview, setPreview] = useState<{
    revision: number;
    selection: StudioSelection | null;
    shape: Progression;
  }>();
  const [applyError, setApplyError] = useState("");
  const shapes = useRef<HTMLDivElement>(null);
  const restoreIncrementFocus = useRef(false);
  const issues = useMemo(() => payRowIssues(value), [value]);
  const selection = paySelection(selected);
  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const symbol =
    symbols.find(({ id }) => id === (selection?.symbolId ?? selected?.id)) ??
    symbols[0];
  const lowCounts = new Set([
    ...value.awards.map(({ count }) => count),
    ...(value.paytable?.rules.map(({ count }) => count) ?? []),
  ]);
  const counts = [1, 2, 3, 4, 5].filter(
    (count) => count >= 3 || lowCounts.has(count),
  );
  const shape =
    preview?.revision === id && preview.selection === selected
      ? preview.shape
      : undefined;
  const result =
    shape && symbol ? proposePayRow(value, symbol, shape) : undefined;
  const proposed = result?.values;
  const otherIssues = [...issues].filter(
    ([rowId]) => !shape || rowId !== symbol?.id,
  );
  const activeCount = selection?.count ?? 5;
  const fitBlocked = fitBlockReason(value);
  const showFit =
    available.includes("optimize") &&
    (value.source !== "independent" || value.winRules !== undefined);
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
      !symbol ||
      !proposed?.size ||
      draft.pending.get() ||
      draft.revision.get().id !== id
    )
      return;
    try {
      draft.edit(`Fit ${symbol.name} paytable row`, (current) =>
        applyPayRow(current, symbol.id, proposed),
      );
      closePreview();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setApplyError(error.message);
    }
  }

  return (
    <section className="studio-preview-card studio-paytable">
      <h2>Paytable</h2>
      <p className="studio-symbol-note">
        Select an award to edit it in the Inspector. Each award is a multiple of
        the original total wager.
      </p>
      {symbol && showFit && (
        <>
          <button
            type="button"
            disabled={pending || Boolean(fitBlocked)}
            onClick={() => {
              fit.setScope({
                kind: "paytable",
                symbolId: symbol.id,
              });
              openStage("optimize");
            }}
          >
            {searching ? "View active search" : "Fit this paytable row"}
          </button>
          {fitBlocked && <p className="studio-symbol-note">{fitBlocked}</p>}
        </>
      )}
      <div className="studio-pay-matrix">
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
                        aria-label={`${row.name}, ${count} matches, ${display(amount)}, ${policy}${next ? `, proposed ${next}×` : ""}`}
                        aria-pressed={
                          selection?.symbolId === row.id &&
                          selection.count === count
                        }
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
          <h3>{symbol.name} progression</h3>
          <div
            className="studio-preview-actions"
            role="group"
            ref={shapes}
            aria-label="Progression shapes"
          >
            {progressions.map((option) => (
              <button
                key={option}
                type="button"
                disabled={pending}
                aria-pressed={shape === option}
                onClick={() => {
                  setApplyError("");
                  setPreview({
                    revision: id,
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
            <>
              {result?.error && <p role="alert">{result.error}</p>}
              {applyError && <p role="alert">{applyError}</p>}
              {result?.tied && (
                <p className="studio-symbol-note">
                  Existing equal awards are kept tied. Clear “Keep equal awards
                  tied” in the Inspector to let that award move within match and
                  tier order.
                </p>
              )}
              {proposed && (
                <p aria-live="polite">
                  {proposed.size
                    ? `${proposed.size} would change · dashed curve is current`
                    : "No awards would change."}
                </p>
              )}
              <div className="studio-preview-actions">
                <button type="button" disabled={pending} onClick={closePreview}>
                  Cancel preview
                </button>
                <button
                  type="button"
                  className="studio-symbol-primary"
                  disabled={!proposed?.size || pending}
                  onClick={apply}
                >
                  Apply row
                </button>
              </div>
            </>
          ) : (
            <p className="studio-symbol-note">
              Choose a shape to preview this row with its locks, bounds and tier
              order.
            </p>
          )}
        </section>
      )}
      <DefaultIncrement
        key={id}
        draft={draft}
        initial={value.paytable?.increment ?? defaultIncrement}
        restoreFocus={restoreIncrementFocus}
      />
    </section>
  );
}
