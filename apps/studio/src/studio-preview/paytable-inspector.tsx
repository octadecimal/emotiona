import { useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import {
  defaultIncrement,
  editPay,
  payPolicies,
  readPayCell,
} from "./paytable-model";
import type { PayPolicy } from "./paytable-model";
import type { EditorProps } from "./registry";
import { useStudioValue } from "./draft";
import { SymbolGlyph } from "./symbol-glyph";

const policyHelp: Record<PayPolicy, string> = {
  Auto: "Allow suggestions to choose this award.",
  Locked: "Keep this exact award when suggesting a progression.",
  Bounded: "Keep suggestions within these limits.",
  Preferred: "Favor an exact amount or a ratio to the previous enabled match.",
  Disabled:
    "Remove this match award. Shorter qualifying matches can still pay.",
};

const actions: Record<PayPolicy, string> = {
  Auto: "Set automatic",
  Locked: "Apply & lock",
  Bounded: "Apply bounds",
  Preferred: "Set preference",
  Disabled: "Disable award",
};

const presets = ["0.1", "0.2", "0.5", "1", "2", "5", "10", "25", "50", "100"];

function field(form: FormData, key: string) {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

function PayFields({
  draft,
  value,
  symbol,
  count,
  restoreFocus,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  value: LinesDraft;
  symbol: LinesSymbol;
  count: number;
  restoreFocus: RefObject<boolean>;
}) {
  const cell = { symbolId: symbol.id, count };
  const current = readPayCell(value, cell);
  const basis = current.amount ?? current.rule?.previous ?? current.increment;
  const [policy, setPolicy] = useState<PayPolicy>(current.policy);
  const [preference, setPreference] = useState<"amount" | "ratio">(
    current.rule?.ratio ? "ratio" : "amount",
  );
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const pending = useStudioValue(draft.pending);
  const amountInput = useRef<HTMLInputElement>(null);
  const editable = !pending || editing;
  const inherited = value.paytable?.increment ?? defaultIncrement;
  const initialOverride =
    current.rule?.increment ??
    (inherited === current.increment ? "" : current.increment);
  const initialMin = current.rule?.min ?? basis;
  const initialMax = current.rule?.max ?? basis;
  const [increment, setIncrement] = useState(initialOverride);
  const [min, setMin] = useState(initialMin);
  const [max, setMax] = useState(initialMax);
  const [independent, setIndependent] = useState(
    current.rule?.independent === true,
  );
  const input = { policy, increment, min, max, preference, independent };
  let boundsError = "";
  let movedAward: string | undefined;
  if (editing && policy === "Bounded") {
    try {
      const next = editPay(value, cell, { ...input, amount: "" });
      const { amount } = readPayCell(next, cell);
      if (amount !== current.amount) movedAward = amount;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      boundsError = error.message;
    }
  }

  function touch() {
    setEditing(true);
    draft.setPending(true, "game");
    setError("");
  }

  function reset() {
    restoreFocus.current = true;
    setPolicy(current.policy);
    setIncrement(initialOverride);
    setMin(initialMin);
    setMax(initialMax);
    setIndependent(current.rule?.independent === true);
    setPreference(current.rule?.ratio ? "ratio" : "amount");
    setEditing(false);
    setError("");
    setResetKey((previous) => previous + 1);
    draft.setPending(false);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      draft.edit(`Edit ${symbol.name} · ${count} matches`, (current) =>
        editPay(current, cell, {
          ...input,
          amount: field(form, "amount"),
        }),
      );
      reset();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setError(error.message);
    }
  }

  return (
    <>
      <h3 className="studio-symbol-heading">
        <SymbolGlyph symbol={symbol} /> {symbol.name}
      </h3>
      <p className="studio-symbol-note">
        {symbol.tier} · {count} matches ·{" "}
        {current.amount ? `${current.amount}× total wager` : "No award"}
      </p>
      <form
        className="studio-symbol-form studio-pay-form"
        key={resetKey}
        onChange={touch}
        onSubmit={apply}
      >
        <fieldset disabled={!editable}>
          <label>
            Optimizer control
            <select
              ref={(element) => {
                if (element && restoreFocus.current) {
                  element.focus();
                  restoreFocus.current = false;
                }
              }}
              value={policy}
              onChange={(event) => {
                const selected = payPolicies.find(
                  (option) => option === event.currentTarget.value,
                );
                if (selected) setPolicy(selected);
              }}
            >
              {payPolicies.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          <p className="studio-symbol-note">{policyHelp[policy]}</p>
          {policy === "Bounded" && (
            <div className="studio-symbol-fit-inputs">
              <label>
                Minimum ×
                <input
                  name="min"
                  inputMode="decimal"
                  value={min}
                  onChange={(event) => setMin(event.currentTarget.value)}
                />
              </label>
              <label>
                Maximum ×
                <input
                  name="max"
                  inputMode="decimal"
                  value={max}
                  onChange={(event) => setMax(event.currentTarget.value)}
                />
              </label>
            </div>
          )}
          {policy === "Preferred" && (
            <label>
              Preference
              <select
                value={preference}
                onChange={(event) =>
                  setPreference(
                    event.currentTarget.value === "ratio" ? "ratio" : "amount",
                  )
                }
              >
                <option value="amount">Award</option>
                <option value="ratio">Ratio to previous award</option>
              </select>
            </label>
          )}
          {(policy === "Locked" || policy === "Preferred") && (
            <label>
              {policy === "Locked"
                ? "Award ×"
                : preference === "ratio"
                  ? "Preferred ratio"
                  : "Preferred award ×"}
              <input
                key={`${policy}:${preference}`}
                ref={amountInput}
                name="amount"
                inputMode="decimal"
                defaultValue={
                  policy === "Locked"
                    ? basis
                    : preference === "ratio"
                      ? (current.rule?.ratio ?? "2")
                      : (current.rule?.target ?? basis)
                }
              />
            </label>
          )}
          {(policy === "Locked" ||
            (policy === "Preferred" && preference === "amount")) && (
            <div
              className="studio-preview-actions studio-pay-presets"
              role="group"
              aria-label="Common awards"
            >
              {presets.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => {
                    if (amountInput.current) amountInput.current.value = amount;
                    touch();
                  }}
                >
                  {amount}×
                </button>
              ))}
            </div>
          )}
          <label>
            Cell increment ×
            <input
              name="increment"
              inputMode="decimal"
              placeholder={inherited}
              value={increment}
              onChange={(event) => setIncrement(event.currentTarget.value)}
            />
          </label>
          <small>Leave empty to use the default increment.</small>
          {policy !== "Disabled" && (
            <label className="studio-pay-tie">
              <input
                type="checkbox"
                checked={!independent}
                onChange={(event) =>
                  setIndependent(!event.currentTarget.checked)
                }
              />
              Keep equal awards tied
            </label>
          )}
          {movedAward && (
            <p role="status">
              Award changes from{" "}
              {current.amount ? `${current.amount}×` : "no award"} to{" "}
              {movedAward}×.
            </p>
          )}
          {(boundsError || error) && <p role="alert">{boundsError || error}</p>}
          <div className="studio-preview-actions">
            {editing && (
              <button
                type="submit"
                className="studio-symbol-primary"
                disabled={Boolean(boundsError)}
              >
                {actions[policy]}
              </button>
            )}
            {policy !== "Locked" && !editing && (
              <button
                type="button"
                className="studio-symbol-primary"
                onClick={() => {
                  setPolicy("Locked");
                  touch();
                }}
              >
                Enter exact award
              </button>
            )}
            {editing && (
              <button type="button" onClick={reset}>
                Cancel edit
              </button>
            )}
          </div>
        </fieldset>
      </form>
    </>
  );
}

export function PaytableInspector({
  draft,
  symbolId,
  count,
}: Pick<EditorProps<LinesDraft>, "draft"> & {
  symbolId: string;
  count: number;
}) {
  const { id, value } = useStudioValue(draft.revision);
  const restoreFocus = useRef(false);
  const symbol = value.symbols.find(
    (item) => item.id === symbolId && item.enabled,
  );
  return symbol ? (
    <PayFields
      key={`${id}:${symbolId}:${count}`}
      draft={draft}
      value={value}
      symbol={symbol}
      count={count}
      restoreFocus={restoreFocus}
    />
  ) : (
    <p>Select an enabled symbol’s award to inspect it.</p>
  );
}
