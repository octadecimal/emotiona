import { panelClassName } from "@slotbench/ui/panel";
import { IconButton } from "@slotbench/ui/button";
import { useEffect, useRef, useState } from "react";
import type { PoolStats, VerificationResult } from "@emotiona/consumer";
import {
  defaultSelectedCheck,
  extractHashes,
  formatShortHash,
  getVerdict,
  listChecks,
  summarizeChecks,
  type CheckStageId,
} from "./checks-model";
import { formatBytes, formatSharePercentExact } from "./format";
import { CheckIcon, ChevronRightIcon, CopyIcon } from "./verifier-icons";

export interface ScorecardProps {
  readonly filename: string;
  readonly byteLength: number;
  readonly result: VerificationResult;
  readonly stats?: PoolStats | null;
  readonly selectedStage?: CheckStageId;
  readonly onSelectStage?: (
    stage: CheckStageId,
    trigger: HTMLButtonElement,
  ) => void;
  readonly isPhone?: boolean;
}

export function Scorecard({
  filename,
  byteLength,
  result,
  stats = null,
  selectedStage,
  onSelectStage,
  isPhone = false,
}: ScorecardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const verdict = getVerdict(result);
  const checks = listChecks(result.report);
  const activeStage = selectedStage ?? defaultSelectedCheck(checks, result.ok);
  const hashes = result.ok ? extractHashes(result.archive) : [];
  const checksSummary = summarizeChecks(checks, result.ok);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setCopiedKey(null);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [filename, result]);

  function handleCopy(key: string, value: string): void {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard && typeof clipboard.writeText === "function") {
      void clipboard.writeText(value).then(
        () => {
          if (!mountedRef.current) return;
          setCopiedKey(key);
          if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current);
          }
          copyTimerRef.current = window.setTimeout(() => {
            copyTimerRef.current = null;
            setCopiedKey((current) => (current === key ? null : current));
          }, 1800);
        },
        () => {
          if (!mountedRef.current) return;
          setCopiedKey(null);
        },
      );
    }
  }

  const versionPart =
    result.report.archiveVersion !== undefined
      ? ` · archive v${result.report.archiveVersion}`
      : "";

  return (
    <section
      className="verifier-checks-stack"
      aria-label="Verification scorecard"
    >
      <div
        className={panelClassName({
          className: `verifier-verdict-panel${isPhone ? " is-phone" : ""}`,
        })}
        data-verdict={verdict.tone}
      >
        <div className="verifier-verdict-top">
          <span
            className="ui-status verifier-verdict-status"
            data-status={verdict.uiStatus}
            aria-hidden="true"
          />
          <div className="verifier-verdict-copy">
            {isPhone ? (
              <h1 className="verifier-verdict-title">{verdict.title}</h1>
            ) : (
              <h2 className="verifier-verdict-title">{verdict.title}</h2>
            )}
            <p className="verifier-text-secondary verifier-verdict-sub">
              {verdict.subtitle}
            </p>
          </div>
          {!isPhone && result.ok && stats !== null && (
            <div
              className="verifier-verdict-stats"
              aria-label="Archive summary"
            >
              <div className="verifier-verdict-stat">
                <span className="ui-label">Rounds</span>
                <strong>{stats.roundCount.toLocaleString("en-US")}</strong>
              </div>
              <div className="verifier-verdict-stat">
                <span className="ui-label">Events</span>
                <strong>{stats.eventCount.toLocaleString("en-US")}</strong>
              </div>
              <div className="verifier-verdict-stat">
                <span className="ui-label">Exact RTP</span>
                <strong>{formatSharePercentExact(stats.rtp, 2)}</strong>
              </div>
            </div>
          )}
        </div>

        {isPhone && (
          <div className="ui-label verifier-verdict-meta">
            {filename} · {formatBytes(byteLength)}
            {versionPart}
          </div>
        )}

        {isPhone && result.ok && stats !== null && (
          <div
            className="verifier-verdict-phone-stats"
            aria-label="Archive summary"
          >
            <div>
              <span className="ui-label">Rounds</span>
              <strong>{stats.roundCount.toLocaleString("en-US")}</strong>
            </div>
            <div>
              <span className="ui-label">Events</span>
              <strong>{stats.eventCount.toLocaleString("en-US")}</strong>
            </div>
            <div>
              <span className="ui-label">Exact RTP</span>
              <strong>{formatSharePercentExact(stats.rtp, 2)}</strong>
            </div>
          </div>
        )}
      </div>

      <div className={panelClassName({ className: "verifier-checks-panel" })}>
        <div className="verifier-panel-head">
          <h2 className="ui-heading">Checks</h2>
          {isPhone && <span className="verifier-spacer" />}
          <span className="ui-label">{checksSummary}</span>
        </div>

        <div className="verifier-check-list" aria-label="Verification stages">
          {checks.map((check) => {
            const selected = !isPhone && check.id === activeStage;
            const failedHighlight = isPhone && check.status === "fail";
            return (
              <button
                key={check.id}
                type="button"
                className={`verifier-check-row${selected || failedHighlight ? " is-selected" : ""}`}
                data-stage={check.id}
                data-status={check.status}
                aria-current={selected ? "true" : undefined}
                onClick={(event) =>
                  onSelectStage?.(check.id, event.currentTarget)
                }
              >
                <span
                  className="ui-status"
                  data-status={check.uiStatus}
                  aria-hidden="true"
                />
                <span className="verifier-check-row-body">
                  <span className="verifier-check-row-name">{check.label}</span>
                  <span className="verifier-sr-only">
                    , {check.statusLabel}.{" "}
                  </span>
                  <span className="ui-label verifier-check-row-message">
                    {check.message}
                  </span>
                </span>
                <ChevronRightIcon size={14} className="verifier-row-chevron" />
              </button>
            );
          })}
        </div>
      </div>

      {hashes.length > 0 && (
        <div
          className={panelClassName({ className: "verifier-identities-panel" })}
          aria-label="Cryptographic identities"
        >
          <div className="verifier-panel-head">
            <h2 className="ui-heading">Identities</h2>
            <span className="ui-label verifier-identities-note">
              Compare these with the ones the studio published.
            </span>
          </div>
          <div
            className="verifier-hash-rows"
            data-wide-labels={
              hashes.some((item) => item.label.length > 10) ? "true" : undefined
            }
          >
            {hashes.map((item) => {
              const copied = copiedKey === item.key;
              return (
                <div key={item.key} className="verifier-hash-row">
                  <span
                    className="ui-label verifier-hash-label"
                    title={item.key}
                  >
                    {item.label}
                  </span>
                  <code
                    className="ui-mono verifier-hash-value"
                    title={item.value}
                  >
                    {formatShortHash(item.value)}
                  </code>
                  <IconButton
                    type="button"
                    className="verifier-hash-copy"
                    label={
                      copied ? `${item.label} copied` : `Copy ${item.label}`
                    }
                    onClick={() => handleCopy(item.key, item.value)}
                    title={copied ? "Copied" : `Copy ${item.label}`}
                  >
                    {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                  </IconButton>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
