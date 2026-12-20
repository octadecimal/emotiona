import { useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { useStudioSelector, useStudioValue } from "../model/draft";
import { fitSession } from "../fit/fit-session";
import { geneticGeneSupport } from "../fit/fit-settings";
import { draftDimensions } from "../model/lines-draft";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import {
  editModeSection,
  effectiveModeId,
  modeEditLabel,
  resolveModeDraft,
} from "../model/mode-overrides";
import type { ResolvedModeDraft } from "../model/mode-overrides";
import {
  defaultIncrement,
  editPay,
  payPolicies,
  readPayCell,
  paysPerLine,
  setDefaultIncrement,
} from "../model/paytable-model";
import type { PayPolicy } from "../model/paytable-model";
import { findOnReel } from "../model/reel-viewing";
import type { EditorProps } from "../model/registry";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";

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

function DefaultIncrement({
  draft,
  modeId,
  readOnly,
  initial,
  restoreFocus,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  modeId: string;
  readOnly: boolean;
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
    if (readOnly) return;
    try {
      draft.edit(
        modeEditLabel(
          draft.revision.get().value,
          modeId,
          "Set default pay increment",
        ),
        (value) =>
          editModeSection(value, modeId, "paytable", (modeDraft) =>
            setDefaultIncrement(modeDraft, input),
          ),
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
          disabled={readOnly || (pending && !editing)}
          onChange={(event) => {
            setInput(event.currentTarget.value);
            setEditing(true);
            draft.setPending(true, "game", resetInput);
          }}
        />
      </label>
      {editing && (
        <div className="studio-preview-actions">
          <button type="submit" className="studio-preview-primary">
            Set increment
          </button>
          <button
            type="button"
            className="studio-preview-outline"
            onClick={reset}
          >
            Cancel increment
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="studio-pay-error">
          {error}
        </p>
      )}
    </form>
  );
}

function PayFields({
  draft,
  openStage,
  available,
  revisionId,
  resolved,
  symbol,
  count,
  restoreFocus,
  showFooter,
  children,
}: {
  draft: EditorProps<LinesDraft>["draft"];
  openStage?: EditorProps<LinesDraft>["openStage"];
  available?: EditorProps<LinesDraft>["available"];
  revisionId: number;
  resolved: ResolvedModeDraft;
  symbol: LinesSymbol;
  count: number;
  restoreFocus: RefObject<boolean>;
  showFooter: boolean;
  children?: ReactNode;
}) {
  const value = resolved.draft;
  const readOnly = resolved.isChild && resolved.inherited.paytable;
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
  const fit = fitSession(draft);
  const searching =
    useStudioSelector(fit.state, (state) => state.kind === "running") ||
    useStudioSelector(fit.geneticState, (state) => state.kind === "running");
  const amountInput = useRef<HTMLInputElement>(null);
  const focusAmountOnMount = useRef(false);
  const focusMinimum = useRef(false);
  const policyBeforeLock = useRef<PayPolicy | null>(null);
  const restoreIncrementFocus = useRef(false);
  const editable = !readOnly && (!pending || editing);
  const inherited = value.paytable?.increment ?? defaultIncrement;
  const initialOverride =
    current.rule?.increment ??
    (inherited === current.increment ? "" : current.increment);
  const initialMin = current.rule?.min ?? basis;
  const initialMax = current.rule?.max ?? basis;
  const [increment, setIncrement] = useState(initialOverride);
  const [min, setMin] = useState(initialMin);
  const [max, setMax] = useState(initialMax);
  const [selectedAward, setSelectedAward] = useState(basis);
  const effectiveStep = increment.trim() || inherited;
  const stepSize = Number(effectiveStep);
  const numericBasis = Number(basis);
  const sliderSteps = Math.ceil((numericBasis * 2) / stepSize);
  const hasSlider =
    (policy === "Auto" || policy === "Locked") &&
    Number.isSafeInteger(sliderSteps) &&
    sliderSteps > 1;
  const sliderIndex = Math.min(
    sliderSteps,
    Math.max(1, Math.round(Number(selectedAward || basis) / stepSize) || 1),
  );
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

  const support = geneticGeneSupport(draft.revision.get().value);
  const fitBlocked = support.blockedReason;
  const showFit =
    !resolved.isChild &&
    Boolean(openStage) &&
    Boolean(available?.includes("optimize")) &&
    support.awards;

  function resetState() {
    policyBeforeLock.current = null;
    setPolicy(current.policy);
    setIncrement(initialOverride);
    setMin(initialMin);
    setMax(initialMax);
    setSelectedAward(basis);
    setIndependent(current.rule?.independent === true);
    setPreference(current.rule?.ratio ? "ratio" : "amount");
    setEditing(false);
    setError("");
    setResetKey((previous) => previous + 1);
  }

  function touch() {
    if (readOnly) return;
    setEditing(true);
    draft.setPending(true, "game", resetState);
    setError("");
  }

  function reset() {
    restoreFocus.current = true;
    resetState();
    draft.setPending(false);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly) return;
    const form = new FormData(event.currentTarget);
    try {
      draft.edit(
        modeEditLabel(
          draft.revision.get().value,
          resolved.modeId,
          `Edit ${symbol.name} · ${count} matches`,
        ),
        (currentDraft) =>
          editModeSection(
            currentDraft,
            resolved.modeId,
            "paytable",
            (modeDraft) =>
              editPay(modeDraft, cell, {
                ...input,
                amount: field(form, "amount"),
              }),
          ),
      );
      reset();
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setError(error.message);
    }
  }

  function unlock() {
    if (readOnly || draft.pending.get()) return;
    try {
      draft.edit(
        modeEditLabel(
          draft.revision.get().value,
          resolved.modeId,
          `Unlock ${symbol.name} · ${count} matches`,
        ),
        (currentDraft) =>
          editModeSection(
            currentDraft,
            resolved.modeId,
            "paytable",
            (modeDraft) =>
              editPay(modeDraft, cell, {
                ...input,
                policy: "Auto",
                amount: "",
              }),
          ),
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setError(error.message);
    }
  }

  function lock() {
    policyBeforeLock.current = policy;
    focusAmountOnMount.current = true;
    setPolicy("Locked");
    touch();
  }

  function toggleLock() {
    if (policy !== "Locked") {
      lock();
      return;
    }
    if (!editing) {
      unlock();
      return;
    }
    const restored = policyBeforeLock.current ?? "Auto";
    policyBeforeLock.current = null;
    setPolicy(restored);
    setError("");
    if (
      restored === current.policy &&
      increment === initialOverride &&
      min === initialMin &&
      max === initialMax &&
      independent === (current.rule?.independent === true) &&
      preference === (current.rule?.ratio ? "ratio" : "amount")
    ) {
      // Keep the switch mounted and focused when reversing only the lock.
      setSelectedAward(basis);
      setEditing(false);
      draft.setPending(false);
    }
  }

  const editActions = (
    <>
      {(boundsError || error) && (
        <p role="alert" className="studio-pay-error">
          {boundsError || error}
        </p>
      )}
      {editing && (
        <div className="studio-pay-actions">
          <button
            type="submit"
            data-tour="paytable-apply"
            className="studio-preview-primary studio-preview-full"
            disabled={Boolean(boundsError)}
          >
            {actions[policy]}
          </button>
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={reset}
          >
            Cancel edit
          </button>
        </div>
      )}
    </>
  );

  return (
    <div
      className={
        showFooter
          ? "studio-pay-inspector studio-pay-stage-fields"
          : "studio-pay-inspector"
      }
    >
      <div className="studio-pay-key">
        <SymbolGlyph symbol={symbol} />
        <div>
          <h3>
            {showFooter ? `${symbol.name} · ${count} matches` : symbol.name}
          </h3>
          <small>
            {showFooter
              ? paysPerLine(value)
                ? "Pays per line, × base wager"
                : "Pays as a multiple of the base wager"
              : `${symbol.tier} · ${symbol.enabled ? "Enabled" : "Disabled"}`}
          </small>
        </div>
      </div>
      {!showFooter && (
        <div className="studio-preview-line">
          <div className="studio-pay-summary">
            <span>{count} matches</span>
            <b>{current.amount === undefined ? "—" : `${current.amount}×`}</b>
          </div>
        </div>
      )}
      <form
        className="studio-symbol-form studio-pay-form"
        key={resetKey}
        onChange={touch}
        onSubmit={apply}
      >
        <fieldset disabled={!editable}>
          {showFooter && (
            <>
              <div className="studio-pay-quick-row">
                {policy === "Locked" ? (
                  <label>
                    Award ×
                    <input
                      ref={(element) => {
                        amountInput.current = element;
                        if (element && focusAmountOnMount.current) {
                          focusAmountOnMount.current = false;
                          element.focus();
                        }
                      }}
                      className="studio-pay-multiplier"
                      data-tour="paytable-amount-input"
                      data-inspector-entry=""
                      name="amount"
                      inputMode="decimal"
                      value={selectedAward}
                      onChange={(event) =>
                        setSelectedAward(event.currentTarget.value)
                      }
                    />
                  </label>
                ) : (
                  <div className="studio-pay-award-display">
                    <span>Award</span>
                    <span className="studio-pay-award-value">
                      {current.amount ? `${current.amount}×` : "—"}
                    </span>
                  </div>
                )}
                {hasSlider && (
                  <input
                    className="studio-pay-award-slider"
                    type="range"
                    aria-label="Exact award slider"
                    min={1}
                    max={sliderSteps}
                    value={sliderIndex}
                    aria-valuetext={`${Number((sliderIndex * stepSize).toFixed(6))}×`}
                    data-inspector-entry=""
                    onChange={(event) => {
                      setSelectedAward(
                        String(
                          Number(
                            (
                              event.currentTarget.valueAsNumber * stepSize
                            ).toFixed(6),
                          ),
                        ),
                      );
                      if (policy !== "Locked")
                        policyBeforeLock.current = policy;
                      setPolicy("Locked");
                    }}
                  />
                )}
              </div>
              <div className="studio-pay-quick-row">
                <span>Lock</span>
                <button
                  type="button"
                  data-tour="paytable-enter-exact"
                  className="button ui-toggle"
                  role="switch"
                  aria-label="Lock"
                  aria-checked={policy === "Locked"}
                  onClick={toggleLock}
                  data-inspector-entry=""
                />
              </div>
              {policy !== "Bounded" && (
                <div className="studio-pay-quick-row">
                  <span>Bounds</span>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      focusMinimum.current = true;
                      setPolicy("Bounded");
                      touch();
                    }}
                  >
                    Set bounds
                  </button>
                </div>
              )}
            </>
          )}
          {policy === "Bounded" && (
            <div className="studio-pay-bound">
              {showFooter && <span aria-hidden="true">Bounds</span>}
              <label>
                <span className={showFooter ? "sr-only" : undefined}>
                  Minimum ×
                </span>
                <input
                  className="studio-pay-multiplier"
                  ref={(element) => {
                    if (element && focusMinimum.current) {
                      focusMinimum.current = false;
                      element.focus();
                    }
                  }}
                  data-inspector-entry=""
                  name="min"
                  inputMode="decimal"
                  value={min}
                  onChange={(event) => setMin(event.currentTarget.value)}
                />
              </label>
              {showFooter && <span aria-hidden="true">to</span>}
              <label>
                <span className={showFooter ? "sr-only" : undefined}>
                  Maximum ×
                </span>
                <input
                  className="studio-pay-multiplier"
                  name="max"
                  inputMode="decimal"
                  value={max}
                  onChange={(event) => setMax(event.currentTarget.value)}
                />
              </label>
            </div>
          )}
          {showFooter && (
            <div className="studio-pay-quick-row">
              <span>Step</span>
              <div
                className="studio-pay-steps"
                role="group"
                aria-label="Cell step"
              >
                {["0.1", "0.5", "1"].map((step) => (
                  <button
                    key={step}
                    type="button"
                    className="button"
                    aria-pressed={effectiveStep === step}
                    onClick={() => {
                      setIncrement(step);
                      touch();
                    }}
                  >
                    {step}×
                  </button>
                ))}
              </div>
            </div>
          )}
          {showFooter && editActions}
          {children}
          <label>
            Optimizer control
            <select
              className="studio-pay-state"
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
          {(!showFooter || editing) && (
            <p className="studio-pay-help">{policyHelp[policy]}</p>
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
          {((policy === "Locked" && !showFooter) || policy === "Preferred") && (
            <label>
              {policy === "Locked"
                ? "Award ×"
                : preference === "ratio"
                  ? "Preferred ratio"
                  : "Preferred award ×"}
              <input
                key={`${policy}:${preference}`}
                ref={(element) => {
                  amountInput.current = element;
                  if (element && focusAmountOnMount.current) {
                    focusAmountOnMount.current = false;
                    element.focus();
                  }
                }}
                className="studio-pay-multiplier"
                data-tour="paytable-amount-input"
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
          {(!showFooter || editing) &&
            (policy === "Locked" ||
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
                      if (showFooter && policy === "Locked")
                        setSelectedAward(amount);
                      else if (amountInput.current)
                        amountInput.current.value = amount;
                      touch();
                    }}
                  >
                    {amount}×
                  </button>
                ))}
              </div>
            )}
          {movedAward && (
            <p role="status">
              Award changes from{" "}
              {current.amount ? `${current.amount}×` : "no award"} to{" "}
              {movedAward}×.
            </p>
          )}
          {!showFooter && !editing && (
            <div className="studio-pay-actions">
              {policy !== "Locked" ? (
                <button
                  type="button"
                  data-tour="paytable-enter-exact"
                  className={`${policy === "Auto" ? "studio-preview-primary" : "studio-preview-outline"} studio-preview-full`}
                  onClick={lock}
                >
                  Enter exact award
                </button>
              ) : (
                <button
                  type="button"
                  className="studio-preview-outline studio-preview-full"
                  onClick={unlock}
                >
                  Unlock award
                </button>
              )}
            </div>
          )}
          <div className="studio-pay-cell-options">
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
          </div>
          {!showFooter && editActions}
        </fieldset>
      </form>
      <div className="studio-pay-actions">
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          disabled={pending}
          onClick={() => {
            if (draft.pending.get()) return;
            draft.select(
              findOnReel(draft, symbol.id) ?? {
                kind: "symbol",
                id: symbol.id,
              },
            );
            gameView(draft).set("Reels");
          }}
        >
          Find on reels →
        </button>
        {showFit && openStage && (
          <>
            <button
              type="button"
              className="studio-preview-outline studio-preview-full"
              disabled={pending || Boolean(fitBlocked)}
              onClick={() => {
                if (!searching) {
                  fit.openGeneticScope({
                    awards: true,
                    reelCounts: false,
                    baseWeights: false,
                    featureWeights: false,
                    stripArrangement: false,
                    paytableSymbolId: symbol.id,
                  });
                }
                openStage("optimize");
              }}
            >
              {searching ? "View active search" : "Fit this paytable row"}
            </button>
            {fitBlocked && <p className="studio-pay-help">{fitBlocked}</p>}
          </>
        )}
      </div>
      {showFooter && (
        <>
          <details className="studio-pay-disclosure">
            <summary>Paytable settings</summary>
            <DefaultIncrement
              key={`${resolved.modeId}:${revisionId}`}
              draft={draft}
              modeId={resolved.modeId}
              readOnly={readOnly}
              initial={inherited}
              restoreFocus={restoreIncrementFocus}
            />
          </details>
          <div className="studio-preview-line studio-pay-footnote">
            <small>Increment · {current.increment}×</small>
            <p className="studio-pay-help">
              {readOnly
                ? `Inherited from Base game. Override ${resolved.modeLabel} paytable to edit.`
                : "Applies to this cell only. Row suggestions are previews until you apply them."}
            </p>
          </div>
        </>
      )}
    </div>
  );
}

export function PaytableStageInspector({
  draft,
  openStage,
  available,
  resolved,
  symbol,
  count,
  children,
  focusRequest,
  onEntryFocus,
}: Pick<EditorProps<LinesDraft>, "draft" | "openStage" | "available"> & {
  resolved: ResolvedModeDraft;
  symbol: LinesSymbol | undefined;
  count: number;
  children: ReactNode;
  focusRequest: number;
  onEntryFocus: () => void;
}) {
  const { id } = useStudioValue(draft.revision);
  const restoreFocus = useRef(false);
  const inspector = useRef<HTMLDivElement>(null);
  const symbolId = symbol?.id;
  useLayoutEffect(() => {
    const scrollBody = inspector.current?.closest(
      ".studio-preview-panel .studio-inspector-body",
    );
    if (scrollBody) scrollBody.scrollTop = 0;
  }, [resolved.modeId, symbolId, count]);
  useLayoutEffect(() => {
    const root = inspector.current;
    // The shared phone sheet handles its own opening focus.
    if (
      !focusRequest ||
      !root ||
      root.closest("[hidden], [inert], .studio-inspector-sheet")
    )
      return;
    const control =
      root.querySelector<HTMLElement>("input[data-inspector-entry]:enabled") ??
      root.querySelector<HTMLElement>("button[data-inspector-entry]:enabled");
    control?.focus();
  }, [focusRequest, symbolId, count]);
  return symbol ? (
    <div
      data-tour="paytable-inspector"
      ref={inspector}
      data-inspector-focus-request={focusRequest ? "" : undefined}
      onFocus={(event) => {
        if (focusRequest && event.target.hasAttribute("data-inspector-entry"))
          onEntryFocus();
      }}
    >
      <PayFields
        key={`${resolved.modeId}:${id}:${symbol.id}:${count}`}
        draft={draft}
        openStage={openStage}
        available={available}
        revisionId={id}
        resolved={resolved}
        symbol={symbol}
        count={count}
        restoreFocus={restoreFocus}
        showFooter
      >
        {children}
      </PayFields>
    </div>
  ) : (
    <p>Select an enabled symbol’s award to inspect it.</p>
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
  const view = useStudioValue(gameView(draft));
  const { id, value: rootValue } = useStudioValue(draft.revision);
  const storedMode = useStudioValue(draft.mode);
  const resolved = resolveModeDraft(
    rootValue,
    effectiveModeId(rootValue, storedMode),
  );
  const value = resolved.draft;
  const restoreFocus = useRef(false);
  if (view === "Paytable") return null;
  const reels = draftDimensions(value).reels;
  const validCount = count >= 1 && count <= reels ? count : reels;
  const symbol = value.symbols.find(
    (item) => item.id === symbolId && item.enabled,
  );
  return symbol ? (
    <div data-tour="paytable-inspector">
      <PayFields
        key={`${resolved.modeId}:${id}:${symbolId}:${validCount}`}
        draft={draft}
        revisionId={id}
        resolved={resolved}
        symbol={symbol}
        count={validCount}
        restoreFocus={restoreFocus}
        showFooter={false}
      />
    </div>
  ) : (
    <p>Select an enabled symbol’s award to inspect it.</p>
  );
}
