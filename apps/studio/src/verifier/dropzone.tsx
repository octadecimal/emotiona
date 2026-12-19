import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { MAX_VERIFY_ARCHIVE_BYTES, formatBytes } from "./format";
import { BUNDLED_SAMPLES, type BundledSample } from "./samples";

export interface DropzoneProps {
  readonly loadedFilename: string | null;
  readonly loadedBytes: number | null;
  readonly activeSampleId: string | null;
  readonly onLoadBytes: (
    bytes: Uint8Array,
    filename: string,
    sampleId?: string,
  ) => void;
  readonly onRejectFile: (
    filename: string,
    byteLength: number,
    message: string,
  ) => void;
  readonly onClear: () => void;
}

export function Dropzone({
  loadedFilename,
  loadedBytes,
  activeSampleId,
  onLoadBytes,
  onRejectFile,
  onClear,
}: DropzoneProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const readTokenRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);

  useEffect(() => {
    return () => {
      readTokenRef.current += 1;
    };
  }, []);

  async function processFile(file: File): Promise<void> {
    const token = readTokenRef.current + 1;
    readTokenRef.current = token;
    if (file.size === 0) {
      setReading(false);
      onRejectFile(file.name, file.size, "Selected file is empty (0 bytes).");
      return;
    }
    if (file.size > MAX_VERIFY_ARCHIVE_BYTES) {
      setReading(false);
      onRejectFile(
        file.name,
        file.size,
        `Archive (${formatBytes(file.size)}) exceeds the ${formatBytes(MAX_VERIFY_ARCHIVE_BYTES)} offline verifier limit.`,
      );
      return;
    }
    setReading(true);
    try {
      const buffer = await file.arrayBuffer();
      if (token !== readTokenRef.current) return;
      onLoadBytes(new Uint8Array(buffer), file.name);
    } catch {
      if (token !== readTokenRef.current) return;
      onRejectFile(
        file.name,
        file.size,
        "Could not read the selected file from disk.",
      );
    } finally {
      if (token === readTokenRef.current) {
        setReading(false);
      }
      if (inputRef.current) {
        inputRef.current.value = "";
      }
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void processFile(file);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (!file) return;
    void processFile(file);
  }

  function handleLoadSample(sample: BundledSample): void {
    readTokenRef.current += 1;
    setReading(false);
    const bytes = sample.getBytes();
    onLoadBytes(bytes, sample.filename, sample.id);
  }

  function handleClear(): void {
    readTokenRef.current += 1;
    setReading(false);
    onClear();
  }

  return (
    <section className="verifier-drop-panel" aria-label="Load Emotiona archive">
      <div className="verifier-drop-top">
        <div className="verifier-drop-heading">
          <h1>Drop an Emotiona archive to verify</h1>
          <p className="verifier-subtitle">
            Inspect USTAR framing, SHA-256 digests, cryptographic identities,
            exact rational weights, and full event ledgers — plus playtest and
            replay every round.
          </p>
        </div>
        <div className="verifier-offline-pill" role="status">
          <span className="verifier-offline-dot" aria-hidden="true" />
          <span>100% offline — processed locally in your browser</span>
        </div>
      </div>

      <div
        className={`verifier-dropzone${dragging ? " is-dragging" : ""}${loadedFilename ? " is-compact" : ""}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept=".tar,application/x-tar"
          className="verifier-file-input"
          onChange={handleInputChange}
          aria-label="Choose an Emotiona .tar archive"
        />

        <div className="verifier-dropzone-body">
          <div className="verifier-dropzone-copy">
            <p className="verifier-dropzone-title">
              {reading
                ? "Reading archive locally…"
                : loadedFilename
                  ? `Loaded: ${loadedFilename}`
                  : "Drag and drop a .tar export archive here"}
            </p>
            <p className="verifier-dropzone-hint">
              {loadedFilename && loadedBytes !== null
                ? `${formatBytes(loadedBytes)} verified in memory · Drop another .tar file to replace`
                : `Supports v1 illustrative and v2–v8 run packages up to ${formatBytes(MAX_VERIFY_ARCHIVE_BYTES)}`}
            </p>
          </div>
          <div className="verifier-dropzone-actions">
            <label
              htmlFor={inputId}
              className="button button-primary verifier-pick-button"
            >
              {loadedFilename ? "Load another .tar" : "Choose .tar file"}
            </label>
            {loadedFilename && (
              <button
                type="button"
                className="button button-secondary"
                onClick={handleClear}
              >
                Clear archive
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="verifier-sample-bar" aria-label="Bundled sample archives">
        <span className="verifier-sample-label">
          Try a bundled sample (zero network requests):
        </span>
        <div className="verifier-sample-buttons">
          {BUNDLED_SAMPLES.map((sample) => {
            const active = activeSampleId === sample.id;
            return (
              <button
                key={sample.id}
                type="button"
                className={`button verifier-sample-button${active ? " is-active" : ""}`}
                onClick={() => handleLoadSample(sample)}
                title={sample.description}
              >
                <span className="verifier-sample-badge">{sample.badge}</span>
                <span>{sample.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
