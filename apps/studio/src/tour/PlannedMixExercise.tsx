import {
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Ref } from "react";
import { count, percent } from "../overview/format";
import { sendStudioRequest } from "../service-transport";
import {
  beginPayoutPlan,
  editPayoutOdds,
  finishPayoutPlan,
  inspectPayoutDraft,
  restorePayoutEdit,
} from "../targets/payout-draft";
import type { PayoutDraft } from "../targets/payout-draft";
import type { PayoutEditPhase } from "../targets/payout-dialog";
import { drawEstimate } from "../targets/payout-editor-summary";
import { oddsText, sliderRange } from "../targets/payout-editor-values";
import { bucketLabels } from "../targets/payout-labels";
import { PayoutSlider, SliderIcon } from "../targets/payout-slider";
import type { OpenPayoutSlider } from "../targets/payout-slider";
import { createServiceClient, serializeRunSpec } from "../targets/service";
import { useTargetsPlan } from "../targets/use-targets-plan";
import "./practice.css";

const bucket = 8;
const client = createServiceClient(sendStudioRequest);

export interface ExerciseControls {
  closeSlider: () => boolean;
  discard: () => void;
}

export function PlannedMixExercise({
  original,
  controls,
  onComplete,
}: {
  original: PayoutDraft;
  controls: Ref<ExerciseControls>;
  onComplete?: (message: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(original);
  const [phase, setPhase] = useState<PayoutEditPhase>("settled");
  const [opening, setOpening] = useState<OpenPayoutSlider | null>(null);
  const dragStart = useRef<PayoutDraft | null>(null);
  const completed = useRef(false);
  const latest = useRef(original);
  const originalKey = useMemo(
    () => serializeRunSpec(original.opening),
    [original],
  );
  const pending = useMemo(() => beginPayoutPlan(draft), [draft]);
  // The validated Targets plan supplies the opening quotas. Only edits need
  // validation here, leaving the run's original plan available for Generate.
  const request =
    pending && pending.request.key !== originalKey ? pending.request : null;
  const planning = useTargetsPlan(request, client, phase);
  const projected =
    pending && planning.outcome
      ? finishPayoutPlan(pending.draft, pending.request, planning.outcome)
      : draft;
  const view = inspectPayoutDraft(projected);
  const odds = view.odds[bucket];
  const limiting = view.projection.supply.limitingBucket;
  const openingView = useMemo(() => inspectPayoutDraft(original), [original]);
  const openingRetained = openingView.projection.retained;

  useEffect(() => {
    if (
      !onComplete ||
      completed.current ||
      dragStart.current ||
      phase !== "settled" ||
      !request ||
      odds === openingView.odds[bucket] ||
      view.planning.status !== "ready" ||
      !openingRetained ||
      view.planning.plan.quotas.some(
        (quota, index) => quota !== openingRetained.counts[index],
      ) ||
      !planning.isCurrent()
    )
      return;

    completed.current = true;
    onComplete(
      `100×+ odds moved from ${oddsText(openingView.odds[bucket])}% to ${oddsText(odds)}%. The estimate moved from ${drawEstimate(openingView)} to ${drawEstimate(view)} draws. Candidate RTP is ${percent(view.projection.candidateRtpPercent)}. The quotas stayed fixed with ${percent(view.projection.retained?.rtpPercent ?? null)} planned retained RTP.`,
    );
  }, [
    odds,
    onComplete,
    openingRetained,
    openingView,
    phase,
    planning,
    request,
    view,
  ]);

  function update(next: PayoutDraft) {
    const spec = inspectPayoutDraft(next).spec;
    const key = spec ? serializeRunSpec(spec) : null;
    planning.invalidate(key === originalKey ? null : key);
    latest.current = next;
    setDraft(next);
    setPhase(dragStart.current ? "editing" : "settled");
  }

  function finishDrag(released: boolean) {
    const snapshot = dragStart.current;
    dragStart.current = null;
    if (snapshot && !released) update(snapshot);
    else setPhase("settled");
  }

  function closeSlider(restoreFocus: boolean) {
    if (!opening) return false;
    finishDrag(false);
    setOpening(null);
    if (restoreFocus) opening.trigger.focus({ preventScroll: true });
    return true;
  }

  useImperativeHandle(controls, () => ({
    closeSlider: () => closeSlider(true),
    discard() {
      planning.invalidate(null, true);
      latest.current = original;
      dragStart.current = null;
      completed.current = false;
      setPhase("settled");
      setOpening(null);
      setDraft(original);
    },
  }));

  function toggle(trigger: HTMLButtonElement) {
    if (closeSlider(true)) return;
    const range = sliderRange(view, "odds", bucket);
    if (!range) return;
    setOpening({
      field: "odds",
      bucket,
      trigger,
      anchor: trigger,
      origin: trigger,
      input: trigger,
      snapshot: latest.current,
      range,
    });
  }

  return (
    <section className="tour-odds" role="group" aria-label="Try the 100×+ odds">
      <div className="tour-odds-heading">
        <button
          className="tour-odds-trigger"
          type="button"
          aria-label="Tune 100×+ draw odds"
          aria-expanded={opening !== null}
          aria-controls={opening ? id : undefined}
          data-tour="tune-100-plus-odds"
          data-tour-focus={opening ? undefined : ""}
          onClick={(event) => toggle(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.altKey && event.key === "ArrowDown" && !opening) {
              event.preventDefault();
              toggle(event.currentTarget);
            }
          }}
        >
          <span>100×+ draw odds</span>
          <strong>{oddsText(odds)}%</strong>
          <SliderIcon />
        </button>
        <span>Auto-balance {view.oddsBalance === "auto" ? "on" : "off"}</span>
      </div>
      <p className="tour-odds-explanation">
        Same payout counts, different draw odds.
      </p>
      <dl className="tour-odds-readout" aria-live="polite">
        <div>
          <dt>
            {limiting === null
              ? "Draw estimate"
              : `${bucketLabels[limiting]} draw estimate`}
          </dt>
          <dd>{drawEstimate(view)}</dd>
        </div>
        <div>
          <dt>
            Candidate RTP <span>All draws</span>
          </dt>
          <dd>{percent(view.projection.candidateRtpPercent)}</dd>
        </div>
        <div>
          <dt>
            Retained RTP{" "}
            <span>
              {openingRetained
                ? `${count(openingRetained.count)} kept results`
                : "Kept results"}
            </span>
          </dt>
          <dd>{percent(view.projection.retained?.rtpPercent ?? null)}</dd>
        </div>
      </dl>
      {opening && (
        <PayoutSlider
          active={opening}
          id={id}
          view={view}
          changed={odds !== opening.range.opening}
          onAdjust={(value) =>
            update(editPayoutOdds(latest.current, bucket, value))
          }
          onDragStart={() => {
            dragStart.current = latest.current;
            setPhase("editing");
          }}
          onDragEnd={finishDrag}
          onUndo={() =>
            update(restorePayoutEdit(latest.current, opening.snapshot, "odds"))
          }
          onClose={closeSlider}
          inline
        />
      )}
    </section>
  );
}
