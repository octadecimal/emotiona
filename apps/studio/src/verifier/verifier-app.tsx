import { useState } from "react";
import {
  OFFLINE_BOUNDARY,
  verifyArchive,
  type VerificationResult,
} from "@emotiona/consumer";
import { Brand } from "../brand";
import { Dropzone } from "./dropzone";
import { MAX_VERIFY_ARCHIVE_BYTES } from "./format";
import { InspectorTabs } from "./inspector-tabs";
import { Scorecard } from "./scorecard";

interface LoadedArchiveState {
  readonly id: number;
  readonly filename: string;
  readonly byteLength: number;
  readonly sampleId: string | null;
  readonly result: VerificationResult;
}

function makeClientRejection(message: string): VerificationResult {
  return {
    ok: false,
    error: { stage: "container", message },
    report: {
      ok: false,
      archiveKind: undefined,
      archiveVersion: undefined,
      checks: {
        container: { status: "fail", message },
        digests: { status: "skipped", message: "not reached" },
        canonicalJson: { status: "skipped", message: "not reached" },
        identities: { status: "skipped", message: "not reached" },
        distributionMath: { status: "skipped", message: "not reached" },
        supplements: { status: "skipped", message: "not reached" },
        eventLedger: { status: "skipped", message: "not reached" },
      },
      offlineBoundary: OFFLINE_BOUNDARY,
    },
  };
}

export function VerifierApp() {
  const [loaded, setLoaded] = useState<LoadedArchiveState | null>(null);
  const [loadSeq, setLoadSeq] = useState(0);

  function handleLoadBytes(
    bytes: Uint8Array,
    filename: string,
    sampleId?: string,
  ): void {
    const result = verifyArchive(bytes, {
      maxArchiveBytes: MAX_VERIFY_ARCHIVE_BYTES,
    });
    const nextId = loadSeq + 1;
    setLoadSeq(nextId);
    setLoaded({
      id: nextId,
      filename,
      byteLength: bytes.byteLength,
      sampleId: sampleId ?? null,
      result,
    });
  }

  function handleRejectFile(
    filename: string,
    byteLength: number,
    message: string,
  ): void {
    const nextId = loadSeq + 1;
    setLoadSeq(nextId);
    setLoaded({
      id: nextId,
      filename,
      byteLength,
      sampleId: null,
      result: makeClientRejection(message),
    });
  }

  function handleClear(): void {
    setLoaded(null);
  }

  return (
    <div className="verifier-shell">
      <header className="studio-header verifier-header">
        <div className="studio-container verifier-header-inner">
          <div className="verifier-brand-group">
            <Brand />
            <span className="verifier-header-badge">
              Offline Archive Verifier
            </span>
          </div>
          <nav className="verifier-header-nav" aria-label="Verifier navigation">
            <a
              className="button button-quiet verifier-nav-link"
              href="/sign-in"
            >
              Sign in to Studio
            </a>
          </nav>
        </div>
      </header>

      <main className="studio-container verifier-main">
        <Dropzone
          loadedFilename={loaded?.filename ?? null}
          loadedBytes={loaded?.byteLength ?? null}
          activeSampleId={loaded?.sampleId ?? null}
          onLoadBytes={handleLoadBytes}
          onRejectFile={handleRejectFile}
          onClear={handleClear}
        />

        {loaded && (
          <>
            <Scorecard
              filename={loaded.filename}
              byteLength={loaded.byteLength}
              result={loaded.result}
            />
            <InspectorTabs
              key={loaded.id}
              archive={loaded.result.ok ? loaded.result.archive : null}
            />
          </>
        )}
      </main>
    </div>
  );
}
