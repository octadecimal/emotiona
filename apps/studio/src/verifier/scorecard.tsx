import { useEffect, useRef, useState } from "react";
import {
  VISUAL_KIT_ARCHIVE_VERSION,
  type CheckStatus,
  type VerificationReport,
  type VerificationResult,
  type VerifiedArchive,
} from "@emotiona/consumer";
import { STAGE_LABELS, STAGE_ORDER, formatBytes } from "./format";

export interface ScorecardProps {
  readonly filename: string;
  readonly byteLength: number;
  readonly result: VerificationResult;
}

interface VerdictInfo {
  readonly tone: "verified" | "development" | "illustrative" | "failed";
  readonly title: string;
  readonly subtitle: string;
}

function getVerdict(result: VerificationResult): VerdictInfo {
  if (!result.ok) {
    return {
      tone: "failed",
      title: "Verification Failed",
      subtitle: `${STAGE_LABELS[result.error.stage]}: ${result.error.message}`,
    };
  }
  const archive = result.archive;
  if (archive.kind === "v1-illustrative") {
    return {
      tone: "illustrative",
      title: "Illustrative v1 Archive",
      subtitle:
        "All v1 USTAR framing, digests, canonical JSON, pool weights, and event ledgers passed offline checks.",
    };
  }
  if (archive.packageKind === "development") {
    return {
      tone: "development",
      title: "Development Archive — Shortfalls Disclosed",
      subtitle: `Archive v${archive.version} passed all cryptographic checks with ${archive.seedShortfalls.length} disclosed seed shortfall${archive.seedShortfalls.length === 1 ? "" : "s"}.`,
    };
  }
  return {
    tone: "verified",
    title: "Verified Archive",
    subtitle: `Archive v${archive.version} passed all offline cryptographic, rational math, and event ledger checks.`,
  };
}

interface HashRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

function extractHashes(archive: VerifiedArchive): readonly HashRow[] {
  if (archive.kind === "v1-illustrative") {
    return [
      { key: "runId", label: "runId", value: archive.provenance.runId },
      {
        key: "snapshotId",
        label: "snapshotId",
        value: archive.provenance.snapshotId,
      },
      {
        key: "definitionId",
        label: "definitionId",
        value: archive.provenance.definitionId,
      },
    ];
  }
  const rows: HashRow[] = [
    { key: "mathHash", label: "mathHash", value: archive.mathHash },
    { key: "planHash", label: "planHash", value: archive.planHash },
    { key: "runHash", label: "runHash", value: archive.runHash },
  ];
  if (archive.distributionHash !== undefined) {
    rows.push({
      key: "distributionHash",
      label: "distributionHash",
      value: archive.distributionHash,
    });
  }
  if (archive.supplements.replayEvidence) {
    rows.push({
      key: "checkpointSha256",
      label: "checkpointSha256",
      value: archive.checkpointSha256,
    });
  }
  return rows;
}

function statusSymbol(status: CheckStatus): string {
  switch (status) {
    case "pass":
      return "✓";
    case "fail":
      return "✕";
    case "skipped":
      return "–";
  }
}

/** Every stage, plus the visual kit for the archive version that carries one. */
function listChecks({ archiveVersion, checks }: VerificationReport) {
  const rows: {
    readonly id: string;
    readonly label: string;
    readonly status: CheckStatus;
    readonly message: string;
  }[] = STAGE_ORDER.map((stage) => ({
    id: stage,
    label: STAGE_LABELS[stage],
    ...checks[stage],
  }));
  const kit = checks["visual-kit"];
  if (kit || archiveVersion === VISUAL_KIT_ARCHIVE_VERSION)
    rows.push({
      id: "visual-kit",
      label: "Visual Kit",
      status: kit?.status ?? "skipped",
      message:
        kit?.status === "pass"
          ? `${kit.message}. Artwork bytes match their SHA-256 IDs.`
          : (kit?.message ?? "not reached"),
    });
  return rows;
}

export function Scorecard({ filename, byteLength, result }: ScorecardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const verdict = getVerdict(result);
  const hashes = result.ok ? extractHashes(result.archive) : [];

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

  return (
    <section className="verifier-scorecard" aria-label="Verification scorecard">
      <div
        className={`verifier-verdict verifier-verdict-${verdict.tone}`}
        role={verdict.tone === "failed" ? "alert" : "status"}
      >
        <div className="verifier-verdict-main">
          <span className="verifier-verdict-icon" aria-hidden="true">
            {verdict.tone === "failed"
              ? "!"
              : verdict.tone === "development"
                ? "▲"
                : "✓"}
          </span>
          <div className="verifier-verdict-text">
            <h2>{verdict.title}</h2>
            <p>{verdict.subtitle}</p>
          </div>
        </div>
        <div className="verifier-verdict-meta">
          <span className="verifier-meta-chip">{filename}</span>
          <span className="verifier-meta-chip">{formatBytes(byteLength)}</span>
          {result.report.archiveVersion !== undefined && (
            <span className="verifier-meta-chip">
              v{result.report.archiveVersion}
            </span>
          )}
        </div>
      </div>

      <div className="verifier-checks-grid" aria-label="Verification stages">
        {listChecks(result.report).map(({ id, label, status, message }) => (
          <div
            key={id}
            className={`verifier-check-badge verifier-check-${status}`}
            data-stage={id}
            data-status={status}
          >
            <div className="verifier-check-header">
              <span className="verifier-check-icon" aria-hidden="true">
                {statusSymbol(status)}
              </span>
              <span className="verifier-check-name">{label}</span>
              <span className="verifier-check-status">{status}</span>
            </div>
            <p className="verifier-check-message">{message}</p>
          </div>
        ))}
      </div>

      {hashes.length > 0 && (
        <div
          className="verifier-identities"
          aria-label="Cryptographic identities"
        >
          <h3>Cryptographic Identities</h3>
          <div className="verifier-hash-list">
            {hashes.map((item) => (
              <div key={item.key} className="verifier-hash-row">
                <span className="verifier-hash-label">{item.label}</span>
                <code className="verifier-hash-value">{item.value}</code>
                <button
                  type="button"
                  className="button button-secondary verifier-copy-button"
                  onClick={() => handleCopy(item.key, item.value)}
                  aria-label={`Copy ${item.label}`}
                >
                  {copiedKey === item.key ? "Copied" : "Copy"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <details className="verifier-boundary">
        <summary className="verifier-boundary-summary">
          <span>Offline Verification Boundary</span>
          <span className="verifier-boundary-note">
            What this browser check proves vs. the Rust release gate
          </span>
        </summary>
        <div className="verifier-boundary-body">
          <div className="verifier-boundary-col">
            <h4>Cryptographically verified offline</h4>
            <ul>
              {result.report.offlineBoundary.verifiedOffline.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="verifier-boundary-gate">
            <h4>Rust release gate only</h4>
            <p>{result.report.offlineBoundary.rustReleaseGateOnly}</p>
          </div>
        </div>
      </details>
    </section>
  );
}
