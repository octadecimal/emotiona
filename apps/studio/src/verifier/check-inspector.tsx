import { useEffect, useRef } from "react";
import type { PoolStats, VerificationResult } from "@emotiona/consumer";
import {
  buildCheckFacts,
  checkStatusLabel,
  type CheckRow,
} from "./checks-model";
import { CloseIcon, PlayIcon } from "./verifier-icons";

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
  const statusText = checkStatusLabel(check.status, result.ok);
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

          {check.status === "skipped" && !result.ok && (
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
          <div className="verifier-insp-note">
            <div className="ui-eyebrow">Verified offline in this browser</div>
            <ul className="verifier-scope-list">
              {result.report.offlineBoundary.verifiedOffline.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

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
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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
