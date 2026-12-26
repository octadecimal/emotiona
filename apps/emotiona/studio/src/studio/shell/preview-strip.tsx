// The strip above a stage while a chat proposal is previewed: what is shown,
// or where to see it, and the way out.

import { useState } from "react";
import { ApplyPayoutWarningDialog } from "../../fit/apply-payout-warnings";
import type { ProposalPreview } from "../../model/proposal-preview";
import { StrokeIcon } from "../../stage-kit/icons";
import "./preview-strip.css";

export type PreviewPlace = "paytable" | "targets";

const placeNames: Readonly<Record<PreviewPlace, string>> = {
  paytable: "Game › Paytable",
  targets: "Targets",
};

export interface PreviewStripProps {
  preview: ProposalPreview;
  /** An unapplied inspector edit, which Apply waits for. */
  pending: boolean;
  /** Where the person is, when a preview can be drawn there. */
  place: PreviewPlace | null;
  show: (place: PreviewPlace) => void;
}

export function PreviewStrip({
  preview,
  pending,
  place,
  show,
}: PreviewStripProps) {
  /** The proposal whose payout warnings are being asked about. */
  const [asking, setAsking] = useState<number | null>(null);
  const { title, stale, awards, targets } = preview;
  const drawn: PreviewPlace = awards.length > 0 ? "paytable" : "targets";
  const here =
    (place === "paytable" && awards.length > 0) ||
    (place === "targets" && targets !== null);
  return (
    <div
      className={`studio-peekbar${stale ? " is-paused" : ""}`}
      role="status"
      aria-label="Preview"
    >
      <span className="studio-peekbar-tag">
        <StrokeIcon size={12}>
          <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
          <circle cx="12" cy="12" r="2.8" />
        </StrokeIcon>
        Preview
      </span>
      <p>
        {stale ? (
          <>
            <b>Preview paused.</b> The game changed after Studio computed “
            {title}”. Recalculate to see it again.
          </>
        ) : here ? (
          <>
            <b>{title}.</b> Dashed values are proposed, not applied. You can
            keep editing.
          </>
        ) : (
          <>
            Previewing “{title}” on {placeNames[drawn]}.
          </>
        )}
      </p>
      <div>
        {stale ? (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void preview.recalculate()}
          >
            Recalculate
          </button>
        ) : here ? (
          <button
            type="button"
            className="button button-secondary"
            disabled={pending}
            onClick={() => {
              if (preview.payoutWarnings.length > 0) setAsking(preview.id);
              else preview.apply();
            }}
          >
            Apply
          </button>
        ) : (
          <button type="button" className="button" onClick={() => show(drawn)}>
            Show
          </button>
        )}
        <button type="button" className="button" onClick={() => preview.end()}>
          End preview
        </button>
      </div>
      <ApplyPayoutWarningDialog
        warnings={asking === preview.id && !stale ? preview.payoutWarnings : []}
        applying={false}
        onConfirm={() => {
          setAsking(null);
          preview.apply();
        }}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}
