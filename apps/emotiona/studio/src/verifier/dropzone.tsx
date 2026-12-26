import { Button } from "@slotbench/ui/button";
import { panelClassName } from "@slotbench/ui/panel";
import type { DragEvent } from "react";
import { SkylineArt } from "../skyline-art";
import { BUNDLED_SAMPLES, type BundledSample } from "./samples";
import {
  ChevronRightIcon,
  OfflineIcon,
  SampleGlyph,
  UploadIcon,
} from "./verifier-icons";

export interface DropzoneProps {
  readonly isPhone: boolean;
  readonly reading: boolean;
  readonly dragging: boolean;
  readonly onChooseFile: () => void;
  readonly onLoadSample: (sample: BundledSample) => void;
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDragLeave: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
}

export function Dropzone({
  isPhone,
  reading,
  dragging,
  onChooseFile,
  onLoadSample,
  onDragOver,
  onDragLeave,
  onDrop,
}: DropzoneProps) {
  return (
    <main
      className="verifier-empty-main"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {!isPhone && (
        <div className="verifier-empty-landscape" aria-hidden="true">
          <SkylineArt variant="c2" layout="compact" />
        </div>
      )}

      <div className="verifier-empty-content">
        <div className="verifier-empty-intro">
          <h1 className="ui-display verifier-empty-title">
            Verify an Emotiona archive
          </h1>
          <p className="verifier-empty-lead">
            {isPhone
              ? "Checks an exported archive, then lets you replay what is inside."
              : "Checks the container, digests, identities, exact math and every round's event ledger, then lets you replay and playtest what is inside."}
          </p>
        </div>

        {isPhone && (
          <div className="verifier-phone-offline ui-label">
            <OfflineIcon size={14} />
            <span>Runs in this browser. Nothing is uploaded.</span>
          </div>
        )}

        <section
          className={`verifier-drop${dragging ? " is-dragging" : ""}`}
          aria-label="Load Emotiona archive"
        >
          <span className="verifier-drop-icon" aria-hidden="true">
            <UploadIcon size={28} />
          </span>
          <b className="ui-heading verifier-drop-title">
            {reading ? "Reading archive locally…" : "Drop a .tar export here"}
          </b>
          <span className="ui-label">
            Archive versions 1 to 9, up to 150 MB
          </span>
          <Button
            type="button"
            variant="primary"
            className="verifier-choose-button"
            onClick={onChooseFile}
          >
            Choose file
          </Button>
        </section>

        <section
          className="verifier-samples-section"
          aria-label="Bundled sample archives"
        >
          <div className="ui-eyebrow">Or try a bundled sample</div>
          <div className="verifier-samples-grid">
            {BUNDLED_SAMPLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                className={panelClassName({
                  className: "verifier-sample-card",
                })}
                onClick={() => onLoadSample(sample)}
                title={sample.description}
              >
                <span className="ui-tile verifier-sample-tile">
                  <SampleGlyph kind={sample.icon} />
                </span>
                <span className="verifier-sample-copy">
                  <b className="verifier-sample-name">{sample.label}</b>
                  <span className="ui-label">{sample.subtitle}</span>
                </span>
                <ChevronRightIcon size={14} className="verifier-row-chevron" />
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
