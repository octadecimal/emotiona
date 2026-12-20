import { useEffect, useRef } from "react";
import type { PoolStats, VerificationResult } from "@emotiona/consumer";
import { buildCheckFacts, listChecks, type CheckRow } from "./checks-model";
import { STAGE_LABELS } from "./format";
import { CloseIcon, PlayIcon } from "./verifier-icons";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      element.isConnected &&
      !element.hasAttribute("hidden") &&
      element.getAttribute("aria-hidden") !== "true",
  );
}

export type VerifierInspectorTab = "check" | "scope";

export interface CheckInspectorProps {
  readonly check: CheckRow;
  readonly result: VerificationResult;
  readonly byteLength: number;
  readonly stats: PoolStats | null;
  readonly activeTab: VerifierInspectorTab;
  readonly onTabChange: (tab: VerifierInspectorTab) => void;
  readonly onClose: () => void;
  readonly onReplayFirstRound?: (() => void) | undefined;
  readonly closeButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly closeLabel?: string;
}

export function CheckInspectorContent({
  check,
  result,
  byteLength,
  stats,
  activeTab,
  onTabChange,
  onClose,
  onReplayFirstRound,
  closeButtonRef,
  closeLabel = "Hide panel",
}: CheckInspectorProps) {
  const facts = buildCheckFacts(check, result, byteLength, stats);
  const statusText = check.statusLabel;
  const hasNotRunChecks =
    !result.ok && listChecks(result.report).some((row) => row.notRun);
  const subtitle =
    check.id === "eventLedger" && result.ok && stats !== null
      ? `${statusText} · ${stats.roundCount} round${stats.roundCount === 1 ? "" : "s"}, ${stats.eventCount} event${stats.eventCount === 1 ? "" : "s"}`
      : statusText;

  return (
    <>
      <div className="verifier-insp-tabs">
        <div
          className="verifier-insp-tablist"
          role="tablist"
          aria-label="Inspector views"
        >
          <button
            type="button"
            role="tab"
            id="verifier-insp-tab-check"
            aria-selected={activeTab === "check"}
            aria-controls="verifier-insp-panel-check"
            className={`verifier-insp-tab${activeTab === "check" ? " is-active" : ""}`}
            onClick={() => onTabChange("check")}
          >
            Check
          </button>
          <button
            type="button"
            role="tab"
            id="verifier-insp-tab-scope"
            aria-selected={activeTab === "scope"}
            aria-controls="verifier-insp-panel-scope"
            className={`verifier-insp-tab${activeTab === "scope" ? " is-active" : ""}`}
            onClick={() => onTabChange("scope")}
          >
            Scope
          </button>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          className="button button-icon verifier-insp-close"
          onClick={onClose}
          title={closeLabel}
          aria-label={closeLabel}
        >
          <CloseIcon size={14} />
        </button>
      </div>

      {activeTab === "check" ? (
        <div
          id="verifier-insp-panel-check"
          role="tabpanel"
          aria-labelledby="verifier-insp-tab-check"
          className="verifier-insp-body"
        >
          <div className="verifier-insp-head">
            <span
              className="ui-status"
              data-status={check.uiStatus}
              aria-hidden="true"
            />
            <div className="verifier-insp-head-copy">
              <h3 className="ui-heading">{check.label}</h3>
              <div className="ui-label">{subtitle}</div>
            </div>
          </div>

          <p className="verifier-text-secondary verifier-insp-message">
            {check.message}
          </p>

          {check.notRun && (
            <p className="ui-label">
              An earlier check failed, so this check did not run.
            </p>
          )}

          {facts.length > 0 && (
            <dl className="verifier-insp-facts">
              {facts.map((fact) => (
                <div key={fact.label} className="verifier-insp-fact-row">
                  <dt className="ui-label">{fact.label}</dt>
                  <dd
                    className={fact.title ? "ui-mono" : undefined}
                    title={fact.title}
                  >
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {check.id === "eventLedger" &&
            result.ok &&
            onReplayFirstRound !== undefined && (
              <button
                type="button"
                className="button button-secondary verifier-insp-action"
                onClick={onReplayFirstRound}
              >
                <PlayIcon size={14} />
                <span>Replay round 1</span>
              </button>
            )}

          <div className="verifier-insp-hr" />

          <div className="verifier-insp-note">
            <div className="ui-eyebrow">What this page cannot check</div>
            <p className="verifier-text-secondary">
              {result.report.offlineBoundary.rustReleaseGateOnly}
            </p>
          </div>
        </div>
      ) : (
        <div
          id="verifier-insp-panel-scope"
          role="tabpanel"
          aria-labelledby="verifier-insp-tab-scope"
          className="verifier-insp-body"
        >
          {result.ok ? (
            <div className="verifier-insp-note">
              <div className="ui-eyebrow">Verified offline in this browser</div>
              <ul className="verifier-scope-list">
                {result.report.offlineBoundary.verifiedOffline.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="verifier-insp-note">
              <div className="ui-eyebrow">What this browser checks</div>
              <p className="verifier-text-secondary">
                This file failed offline checks at{" "}
                {STAGE_LABELS[result.error.stage]}
                {hasNotRunChecks ? ", so later checks did not run." : "."}
              </p>
              <p className="verifier-text-secondary">
                For an intact archive, this page checks container framing,
                SHA-256 digests, canonical JSON, cryptographic identities, exact
                rational math, any included supplements and the round event
                ledger locally.
              </p>
            </div>
          )}

          <div className="verifier-insp-hr" />

          <div className="verifier-insp-note">
            <div className="ui-eyebrow">Rust release gate only</div>
            <p className="verifier-text-secondary">
              {result.report.offlineBoundary.rustReleaseGateOnly}
            </p>
          </div>
        </div>
      )}
    </>
  );
}

export interface PhoneCheckSheetProps extends Omit<
  CheckInspectorProps,
  "closeButtonRef" | "closeLabel"
> {
  readonly open: boolean;
}

export function PhoneCheckSheet({
  open,
  onClose,
  ...props
}: PhoneCheckSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const focusables = getFocusableElements(sheet);
      if (focusables.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (!active || !sheet.contains(active) || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || !sheet.contains(active) || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const onFocusIn = (event: FocusEvent): void => {
      const sheet = sheetRef.current;
      if (!sheet) return;
      const target = event.target as Node | null;
      if (target && sheet.contains(target)) return;
      const focusables = getFocusableElements(sheet);
      (focusables[0] ?? closeButtonRef.current ?? sheet).focus();
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <div
        className="ui-scrim verifier-sheet-scrim"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="ui-sheet verifier-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={
          props.activeTab === "scope" ? "Verification scope" : props.check.label
        }
      >
        <CheckInspectorContent
          {...props}
          onClose={onClose}
          closeButtonRef={closeButtonRef}
          closeLabel="Close details"
        />
      </div>
    </>
  );
}
