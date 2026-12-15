import { useEffectEvent, useLayoutEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { PayoutDraft, PayoutDraftView } from "./payout-draft";
import { drawEstimate } from "./payout-editor-summary";
import {
  bucketColors,
  fieldNames,
  oddsText,
  sliderText,
} from "./payout-editor-values";
import type {
  PayoutEditorField,
  PayoutSliderRange,
} from "./payout-editor-values";
import { bucketLabels } from "./payout-labels";
import type { Bucket } from "./service";
import { count } from "../overview/format";

export interface OpenPayoutSlider {
  field: PayoutEditorField;
  bucket: Bucket;
  anchor: HTMLElement;
  origin: HTMLElement;
  input: HTMLElement;
  trigger: HTMLButtonElement;
  snapshot: PayoutDraft;
  range: PayoutSliderRange;
}

function placeSlider(panel: HTMLElement, anchor: HTMLElement) {
  const viewport = window.visualViewport;
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? window.innerHeight;
  const edge = 8;
  const gap = 10;
  const left = x + edge;
  const right = x + width - edge;
  const top = y + edge;
  const bottom = y + height - edge;
  const field = anchor.getBoundingClientRect();
  if (
    field.right < x ||
    field.left > x + width ||
    field.bottom < y ||
    field.top > y + height
  )
    return false;
  panel.style.width = `${Math.min(344, right - left)}px`;
  panel.style.maxHeight = `${bottom - top}px`;
  const { width: panelWidth, height: panelHeight } =
    panel.getBoundingClientRect();
  const centerX = field.left + field.width / 2;
  const centerY = field.top + field.height / 2;
  const fitsRight = right - field.right >= panelWidth + gap;
  const fitsLeft = field.left - left >= panelWidth + gap;
  const fitsBelow = bottom - field.bottom >= panelHeight + gap;
  const useAbove = !fitsBelow && field.top - top > bottom - field.bottom;
  const direction = fitsRight
    ? "right"
    : fitsLeft
      ? "left"
      : useAbove
        ? "above"
        : "below";
  const desiredX =
    direction === "right"
      ? field.right + gap
      : direction === "left"
        ? field.left - panelWidth - gap
        : centerX - panelWidth / 2;
  const beside = fitsRight || fitsLeft;
  const desiredY = beside
    ? centerY - panelHeight / 2
    : useAbove
      ? field.top - panelHeight - gap
      : field.bottom + gap;
  const actualX = Math.max(left, Math.min(desiredX, right - panelWidth));
  const actualY = Math.max(top, Math.min(desiredY, bottom - panelHeight));
  panel.style.left = `${actualX}px`;
  panel.style.top = `${actualY}px`;
  panel.style.maxHeight = `${bottom - actualY}px`;
  panel.dataset.side = direction;
  panel.dataset.docked = String(!beside && Math.abs(actualY - desiredY) > 1);
  const notch = beside ? centerY - actualY : centerX - actualX;
  panel.style.setProperty(
    "--payout-notch",
    `${Math.max(14, Math.min(notch, (beside ? panelHeight : panelWidth) - 14))}px`,
  );
  return true;
}

export function SliderIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    >
      <path d="M2 10h4m6 0h6" />
      <circle cx="9" cy="10" r="2.9" />
    </svg>
  );
}

const precisePercent = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const livePercent = (value: number | null | undefined) =>
  value == null ? "Unavailable" : `${precisePercent.format(value)}%`;

export function PayoutSlider({
  active,
  id,
  view,
  changed,
  onAdjust,
  onDragStart,
  onDragEnd,
  onUndo,
  onClose,
  inline = false,
}: {
  active: OpenPayoutSlider;
  id: string;
  view: PayoutDraftView;
  changed: boolean;
  onAdjust: (value: string) => void;
  onDragStart: () => void;
  onDragEnd: (released: boolean) => void;
  onUndo: () => void;
  onClose: (restoreFocus: boolean) => void;
  inline?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<HTMLInputElement>(null);
  const pointerRef = useRef<number | null>(null);
  const { field, bucket, range, anchor, trigger } = active;
  const title = `${bucketLabels[bucket]} ${fieldNames[field]}`;
  const isOdds = field === "odds";
  const text = view[field]?.[bucket] ?? range.opening;
  const sliderValue = Math.round(Number(text) * range.scale);
  const currentValue = Number.isFinite(sliderValue)
    ? Math.max(range.min, Math.min(sliderValue, range.max))
    : range.at;
  const display = (value: string) =>
    isOdds ? `${oddsText(value)}%` : count(Number(value));
  const formatBound = (value: number) => display(sliderText(field, value));
  const difference = isOdds ? view.oddsDifference : view.quotaDifference;
  const invalidTotal = difference !== null && Number(difference) !== 0;
  const limiting = view.projection.supply.limitingBucket;
  const estimate = drawEstimate(view);
  const target = view.projection.retained;
  const finishDrag = useEffectEvent((released: boolean) => onDragEnd(released));
  const dismiss = useEffectEvent(() => onClose(false));

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    function position(event?: Event) {
      if (inline || pointerRef.current !== null || !panelRef.current) return;
      if (
        event?.type === "scroll" &&
        event.target instanceof Node &&
        panelRef.current.contains(event.target)
      )
        return;
      if (!placeSlider(panelRef.current, anchor)) dismiss();
    }
    function finish(event?: PointerEvent) {
      if (
        pointerRef.current === null ||
        (event && event.pointerId !== pointerRef.current)
      )
        return;
      pointerRef.current = null;
      finishDrag(event?.type === "pointerup");
      position();
    }
    function outside(event: Event) {
      if (
        event.target instanceof Node &&
        !panel?.contains(event.target) &&
        !trigger.contains(event.target)
      ) {
        finish();
        dismiss();
      }
    }
    const events = new AbortController();
    const { signal } = events;
    const visual = window.visualViewport;
    window.addEventListener("pointerup", finish, { signal });
    window.addEventListener("pointercancel", finish, { signal });
    window.addEventListener("blur", () => finish(), { signal });
    window.addEventListener("resize", position, { signal });
    window.addEventListener("scroll", position, {
      capture: true,
      passive: true,
      signal,
    });
    visual?.addEventListener("scroll", position, { passive: true, signal });
    visual?.addEventListener("resize", position, { signal });
    if (!inline) {
      document.addEventListener("pointerdown", outside, {
        capture: true,
        signal,
      });
      document.addEventListener("focusin", outside, { signal });
    }
    position();
    rangeRef.current?.focus({ preventScroll: true });
    return () => events.abort();
  }, [anchor, inline, trigger]);

  function nudge(direction: number) {
    const next = Math.max(
      range.min,
      Math.min(currentValue + direction * range.step, range.max),
    );
    if (next !== currentValue) onAdjust(sliderText(field, next));
  }

  const panel = (
    <div
      ref={panelRef}
      id={id}
      className="payout-slider"
      role={inline ? "group" : "dialog"}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && event.target === rangeRef.current)
        ) {
          event.preventDefault();
          event.stopPropagation();
          onClose(true);
        } else if (
          !inline &&
          event.key === "Tab" &&
          event.target instanceof HTMLElement &&
          ((event.shiftKey &&
            event.target === contentRef.current?.querySelector("button")) ||
            (!event.shiftKey && event.target.id === `${id}-undo`))
        ) {
          event.preventDefault();
          onClose(false);
          active.input.focus({ preventScroll: true });
        }
      }}
    >
      <div className="payout-slider-content" ref={contentRef}>
        <div className="payout-slider-heading">
          <h3 id={`${id}-title`}>
            <span
              className="payout-swatch"
              style={{ background: bucketColors[bucket] }}
            />
            {title}
          </h3>
          <span className="payout-slider-value" aria-hidden="true">
            {display(text)}
          </span>
          <button
            type="button"
            className="payout-slider-close"
            aria-label="Close slider"
            onClick={() => onClose(true)}
          >
            ×
          </button>
        </div>
        <div className="payout-slider-track">
          <button
            className="payout-step"
            type="button"
            aria-label={`Decrease ${title}`}
            aria-disabled={currentValue <= range.min}
            onClick={() => nudge(-1)}
          >
            −
          </button>
          <input
            type="range"
            ref={rangeRef}
            min={range.min}
            max={range.max}
            step={range.step}
            value={currentValue}
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-step`}
            aria-valuetext={
              isOdds ? display(text) : `${display(text)} retained outcomes`
            }
            data-tour-focus={inline ? "" : undefined}
            style={
              {
                "--payout-slider-fill": `${(100 * (currentValue - range.min)) / (range.max - range.min)}%`,
              } as CSSProperties
            }
            onPointerDown={(event) => {
              if (event.button !== 0 || pointerRef.current !== null) return;
              pointerRef.current = event.pointerId;
              onDragStart();
            }}
            onChange={(event) =>
              onAdjust(sliderText(field, event.currentTarget.valueAsNumber))
            }
          />
          <button
            className="payout-step"
            type="button"
            aria-label={`Increase ${title}`}
            aria-disabled={currentValue >= range.max}
            onClick={() => nudge(1)}
          >
            +
          </button>
        </div>
        <div className="payout-slider-scale">
          <span>{formatBound(range.min)}</span>
          <span id={`${id}-step`}>
            Step {range.step / range.scale}
            {isOdds ? " pp" : ""}
          </span>
          <span>{formatBound(range.max)}</span>
        </div>
        <dl className="payout-slider-impact">
          {isOdds ? (
            <>
              <div>
                <dt>Estimated draws</dt>
                <dd>{estimate}</dd>
              </div>
              <div>
                <dt>Limited by</dt>
                <dd>
                  {limiting === null ? "Unavailable" : bucketLabels[limiting]}
                </dd>
              </div>
              <div>
                <dt>Expected candidate RTP</dt>
                <dd>{livePercent(view.projection.candidateRtpPercent)}</dd>
              </div>
            </>
          ) : (
            <>
              <div>
                <dt>Retained RTP</dt>
                <dd>{livePercent(target?.rtpPercent)}</dd>
              </div>
              <div>
                <dt>Retained hit rate</dt>
                <dd>{livePercent(target?.hitPercent)}</dd>
              </div>
            </>
          )}
          {invalidTotal && (
            <div className="payout-warning">
              <dt>{isOdds ? "Odds imbalance" : "Quota imbalance"}</dt>
              <dd>
                {isOdds
                  ? `${difference} pp`
                  : `${Number(difference) > 0 ? "+" : ""}${count(Number(difference))}`}
              </dd>
            </div>
          )}
        </dl>
        <div className="payout-slider-footer">
          <button
            type="button"
            id={`${id}-undo`}
            aria-disabled={!changed}
            aria-describedby={`${id}-opening`}
            onClick={() => {
              if (changed) onUndo();
              rangeRef.current?.focus({ preventScroll: true });
            }}
          >
            Undo slider changes
          </button>
          <span id={`${id}-opening`}>Opened at {display(range.opening)}</span>
        </div>
      </div>
    </div>
  );

  return inline
    ? panel
    : createPortal(
        panel,
        active.anchor.closest("[data-payout-dialog]") ?? document.body,
      );
}
