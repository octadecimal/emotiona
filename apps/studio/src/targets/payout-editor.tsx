import { useEffect, useId, useRef, useState } from "react";
import { count, percent, points } from "../overview/format";
import {
  editPayoutOdds,
  editPayoutQuota,
  inspectPayoutDraft,
  restorePayoutEdit,
  setPayoutBalance,
} from "./payout-draft";
import type { PayoutDraft, PayoutDraftView } from "./payout-draft";
import {
  contributionPoints,
  drawEstimate,
  PayoutEditorSummary,
} from "./payout-editor-summary";
import {
  bucketColors,
  fieldNames,
  oddsText,
  sliderRange,
} from "./payout-editor-values";
import type { PayoutEditorField } from "./payout-editor-values";
import { BUCKETS } from "./payout-projections";
import { PayoutSlider, SliderIcon } from "./payout-slider";
import type { OpenPayoutSlider } from "./payout-slider";
import { PAYOUTS } from "./service";
import type { Bucket } from "./service";
import { bucketLabels } from "./payout-labels";
import "./payout-editor.css";

const fields = ["odds", "quotas"] as const;

export interface PayoutEditorProps {
  draft: PayoutDraft;
  onDraftChange: (draft: PayoutDraft, phase: "editing" | "settled") => void;
}

function PayoutField({
  field,
  bucket,
  text,
  view,
  readOnly,
  id,
  guideId,
  sliderId,
  opening,
  onOpen,
  onEdit,
}: {
  field: PayoutEditorField;
  bucket: Bucket;
  text: string;
  view: PayoutDraftView;
  readOnly: boolean;
  id: string;
  guideId: string;
  sliderId: string;
  opening: boolean;
  onOpen: (slider: Omit<OpenPayoutSlider, "snapshot">) => void;
  onEdit: (text: string) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [typing, setTyping] = useState(false);
  const isOdds = field === "odds";
  const range = readOnly ? null : sliderRange(view, field, bucket);
  const label = `${bucketLabels[bucket]} ${fieldNames[field]}`;
  const invalid = view.issues.some(
    (issue) => issue.field === field && issue.bucket === bucket,
  );
  const description =
    [range && guideId, invalid && `${id}-issue`].filter(Boolean).join(" ") ||
    undefined;

  function open(origin: HTMLElement) {
    if (range && anchor.current && input.current && trigger.current) {
      onOpen({
        field,
        bucket,
        range,
        anchor: anchor.current,
        input: input.current,
        trigger: trigger.current,
        origin,
      });
    }
  }

  return (
    <div className="payout-field" ref={anchor}>
      <input
        ref={input}
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-keyshortcuts={range ? "Alt+ArrowDown" : undefined}
        aria-describedby={description}
        type="text"
        inputMode={isOdds ? "decimal" : "numeric"}
        autoComplete="off"
        spellCheck={false}
        value={isOdds && !typing ? oddsText(text) : text}
        readOnly={readOnly}
        tabIndex={readOnly ? -1 : undefined}
        onBlur={() => setTyping(false)}
        onChange={(event) => {
          setTyping(true);
          onEdit(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (
            range &&
            event.key === "ArrowDown" &&
            event.altKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.metaKey
          ) {
            event.preventDefault();
            open(event.currentTarget);
          }
        }}
      />
      {isOdds && <span aria-hidden="true">%</span>}
      {!readOnly && (
        <button
          ref={trigger}
          type="button"
          className="payout-slider-trigger"
          disabled={!range && !opening}
          tabIndex={-1}
          aria-label={`Adjust ${label} with slider`}
          title={
            range
              ? `Adjust ${label} with slider (Alt + ↓)`
              : `Enter a valid ${fieldNames[field]} to use the slider`
          }
          aria-haspopup="dialog"
          aria-expanded={opening}
          aria-controls={opening ? sliderId : undefined}
          data-tour={isOdds && bucket === 8 ? "tune-100-plus-odds" : undefined}
          onClick={(event) => {
            open(event.currentTarget);
          }}
        >
          <SliderIcon />
        </button>
      )}
    </div>
  );
}

const fixedPercent = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
const quotaStatus = {
  explicit: "Explicit quotas",
  "fitted-pending": "Fitted quotas pending",
  "fitted-provisional": "Fitted quotas · provisional",
  "fitted-validated": "Fitted quotas · validated",
};

export function PayoutEditor({ draft, onDraftChange }: PayoutEditorProps) {
  const id = useId();
  const sliderId = `${id}-slider`;
  const guideId = `${id}-guide`;
  const [opening, setOpening] = useState<OpenPayoutSlider | null>(null);
  const active = opening?.snapshot.opening === draft.opening ? opening : null;
  const [isDragging, setDragging] = useState(false);
  const drag = useRef<{ latest: PayoutDraft | null } | null>(null);
  const view = inspectPayoutDraft(draft);
  const contributions = contributionPoints(view);
  const limiting = view.projection.supply.limitingBucket;
  const valid = view.issues.length === 0;
  const [announcement, setAnnouncement] = useState("");
  const auto = view.oddsBalance === "auto" && view.quotaBalance !== "manual";

  useEffect(() => {
    if (isDragging && active !== null) return;
    const update = window.setTimeout(() => {
      const validity = valid
        ? "Payout fields are valid."
        : "Check payout fields for errors.";
      const limit =
        limiting === null ? "" : ` Limiting bucket: ${bucketLabels[limiting]}.`;
      setAnnouncement(validity + limit);
    }, 300);
    return () => window.clearTimeout(update);
  }, [active, isDragging, limiting, valid]);

  function endDrag() {
    const latest = drag.current?.latest;
    drag.current = null;
    setDragging(false);
    if (latest?.opening === draft.opening) onDraftChange(latest, "settled");
  }

  function closeSlider(restoreFocus: boolean) {
    endDrag();
    setOpening(null);
    if (restoreFocus) active?.origin.focus({ preventScroll: true });
  }

  function openSlider(slider: Omit<OpenPayoutSlider, "snapshot">) {
    endDrag();
    setOpening(
      active?.anchor === slider.anchor ? null : { ...slider, snapshot: draft },
    );
  }

  function edit(field: PayoutEditorField, bucket: Bucket, text: string) {
    if (!active) drag.current = null;
    const current = drag.current?.latest ?? draft;
    const next =
      field === "odds"
        ? editPayoutOdds(current, bucket, text)
        : editPayoutQuota(current, bucket, text);
    if (next === current) return;
    if (drag.current) drag.current.latest = next;
    onDraftChange(next, drag.current ? "editing" : "settled");
  }

  function balance() {
    const mode = auto ? "manual" : "auto";
    const odds = setPayoutBalance(draft, "odds", mode);
    onDraftChange(setPayoutBalance(odds, "quotas", mode), "settled");
  }

  return (
    <div className="payout-editor">
      <section
        className="payout-card payout-matrix"
        aria-labelledby={`${id}-matrix`}
      >
        <div className="payout-card-heading">
          <div>
            <h2 id={`${id}-matrix`}>Payout buckets</h2>
            <p>Tune draw odds and quotas for the fixed payouts.</p>
          </div>
          <button
            className="payout-balance-toggle"
            type="button"
            aria-pressed={auto}
            onClick={balance}
          >
            <span aria-hidden="true" />
            Auto-balance 0×
          </button>
        </div>
        <p className="payout-slider-guide" id={guideId}>
          <SliderIcon /> Open a slider beside a value or press <kbd>Alt</kbd> +{" "}
          <kbd>↓</kbd> in the field.
        </p>
        <div className="payout-balance-info">
          <span className="payout-balance-label">0× adjustments</span>
          <span>
            Odds{" "}
            <strong>
              {view.oddsBalance === "auto"
                ? `${view.oddsZeroAdjustment ?? "0"} pp`
                : "Manual"}
            </strong>
          </span>
          <span>
            Quota{" "}
            <strong>
              {view.quotaBalance === "auto"
                ? `${(view.quotaZeroAdjustment ?? 0) > 0 ? "+" : ""}${count(view.quotaZeroAdjustment ?? 0)}`
                : view.quotaBalance === "manual"
                  ? "Manual"
                  : "Fitted"}
            </strong>
          </span>
        </div>
        <div className="payout-live-summary" aria-hidden="true">
          <span>
            Retained RTP{" "}
            <strong>
              {percent(view.projection.retained?.rtpPercent ?? null)}
            </strong>
          </span>
          <span>
            Candidate RTP{" "}
            <strong>{percent(view.projection.candidateRtpPercent)}</strong>
          </span>
          <span>
            Est. draws <strong>{drawEstimate(view)}</strong>
          </span>
        </div>
        <p className="payout-quota-status">{quotaStatus[view.countsStatus]}</p>
        <table
          className="payout-table"
          role="table"
          aria-label="Fixed payout model"
        >
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col">Bucket</th>
              <th scope="col">Payout</th>
              <th scope="col">Draw odds</th>
              <th scope="col">Quota</th>
              <th scope="col">RTP contribution</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {BUCKETS.map((bucket) => {
              const contribution = contributions[bucket] ?? null;
              return (
                <tr key={bucket} role="row">
                  <th scope="row" role="rowheader">
                    <span className="payout-bucket">
                      <span
                        className="payout-swatch"
                        style={{ background: bucketColors[bucket] }}
                      />
                      {bucketLabels[bucket]}
                    </span>
                  </th>
                  <td role="cell" data-label="Payout">
                    <span className="payout-fixed">{PAYOUTS[bucket]}×</span>
                  </td>
                  {fields.map((field) => {
                    const text = view[field]?.[bucket];
                    const readOnly =
                      field === "odds"
                        ? bucket === 0 && view.oddsBalance === "auto"
                        : view.quotaBalance === null ||
                          (bucket === 0 && view.quotaBalance === "auto");
                    return (
                      <td
                        key={field}
                        role="cell"
                        data-label={field === "odds" ? "Draw odds" : "Quota"}
                      >
                        {text === undefined ? (
                          <span className="payout-fixed">—</span>
                        ) : (
                          <PayoutField
                            field={field}
                            bucket={bucket}
                            text={text}
                            view={view}
                            readOnly={readOnly}
                            id={`${id}-${field}-${bucket}`}
                            guideId={guideId}
                            sliderId={sliderId}
                            opening={
                              active?.bucket === bucket &&
                              active.field === field
                            }
                            onOpen={openSlider}
                            onEdit={(text) => edit(field, bucket, text)}
                          />
                        )}
                      </td>
                    );
                  })}
                  <td role="cell" className="payout-contribution">
                    <span
                      className="payout-contribution-bar"
                      aria-hidden="true"
                    >
                      <i
                        style={{
                          backgroundColor: bucketColors[bucket],
                          width: `${Math.min(100, (contribution ?? 0) * 4)}%`,
                        }}
                      />
                    </span>
                    <span>
                      {contribution === null ? "—" : points(contribution)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot role="rowgroup">
            <tr role="row">
              <th scope="row" role="rowheader">
                Total
              </th>
              <td role="cell" />
              <td
                role="cell"
                data-label="Draw odds"
                className={
                  Number(view.oddsDifference) !== 0
                    ? "payout-warning"
                    : undefined
                }
              >
                {view.oddsDifference === null
                  ? "—"
                  : `${fixedPercent.format(100 + Number(view.oddsDifference))}%`}
              </td>
              <td
                role="cell"
                data-label="Quota"
                className={
                  Number(view.quotaDifference) !== 0
                    ? "payout-warning"
                    : undefined
                }
              >
                {view.projection.retained
                  ? count(view.projection.retained.count)
                  : "—"}
              </td>
              <td role="cell" className="payout-contribution">
                {view.projection.retained?.rtpPercent == null
                  ? "—"
                  : points(view.projection.retained.rtpPercent)}
              </td>
            </tr>
          </tfoot>
        </table>
        {view.issues.length > 0 && (
          <ul className="payout-issues" aria-label="Payout validation errors">
            {view.issues.map((issue, index) => {
              const difference =
                issue.field === "odds"
                  ? `${view.oddsDifference} pp`
                  : `${Number(view.quotaDifference) > 0 ? "+" : ""}${count(Number(view.quotaDifference))}`;
              const first = view.issues.findIndex(
                (other) =>
                  other.field === issue.field && other.bucket === issue.bucket,
              );
              return (
                <li
                  key={`${issue.field}-${issue.bucket}-${issue.code}`}
                  id={
                    issue.bucket !== null && first === index
                      ? `${id}-${issue.field}-${issue.bucket}-issue`
                      : undefined
                  }
                >
                  {issue.bucket === null ? (
                    <strong>
                      {issue.field === "odds"
                        ? "Odds imbalance"
                        : "Quota imbalance"}{" "}
                      {difference}.{" "}
                    </strong>
                  ) : (
                    <strong>
                      {bucketLabels[issue.bucket]} {fieldNames[issue.field]}
                      .{" "}
                    </strong>
                  )}
                  {issue.message}
                </li>
              );
            })}
          </ul>
        )}
        <p className="payout-editor-help">
          {auto
            ? "0× absorbs changes to odds and quotas."
            : `Odds must total 100% and quotas must total ${count(draft.opening.poolSize)}.`}
        </p>
      </section>
      <PayoutEditorSummary
        draft={draft}
        view={view}
        contributions={contributions}
        headingId={`${id}-summary`}
      />
      <span className="payout-announcement" role="status">
        {announcement}
      </span>
      {active && (
        <PayoutSlider
          key={`${active.field}-${active.bucket}`}
          active={active}
          view={view}
          id={sliderId}
          changed={draft[active.field] !== active.snapshot[active.field]}
          onAdjust={(text) => edit(active.field, active.bucket, text)}
          onDragStart={() => {
            drag.current = { latest: null };
            setDragging(true);
          }}
          onDragEnd={endDrag}
          onClose={closeSlider}
          onUndo={() => {
            drag.current = null;
            setDragging(false);
            onDraftChange(
              restorePayoutEdit(draft, active.snapshot, active.field),
              "settled",
            );
          }}
        />
      )}
    </div>
  );
}
