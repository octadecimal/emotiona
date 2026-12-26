import { toggleClassName } from "@slotbench/ui/toggle";
import { Button } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import { useId, useRef, useState } from "react";
import { signal, useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import type { EditorProps } from "../model/registry";
import {
  resolveActiveTargets,
  withActiveTargets,
} from "../model/active-targets";
import {
  fraction,
  lessThan,
  product,
  quotient,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import { buildAllocationLedger } from "../model/lines-allocation";
import type {
  LinesAllocationInput,
  LinesAllocationLedger,
} from "../model/lines-allocation";
import {
  addExact,
  changeMixSeeds,
  editMix,
  lockMix,
  mixHitRate,
  mixRangeMean,
  sameValue,
} from "../model/live-mix";
import type { MixQuantity, MixSelection } from "../model/live-mix";
import {
  decimalInput,
  decimalText,
  featureContributionSummary,
  multiplier,
  percent,
  rangeColor,
  rangeLabel,
  selectedTarget,
  targetView,
} from "../model/live-mix-display";
import type { TargetDraft } from "../model/live-mix-display";
import { wagerUnits } from "../model/live-mix-starter";
import {
  decodeRoundTargets,
  maxRoundTargets,
} from "../model/round-target-intent";
import {
  clearFeatureTarget,
  contributionColor,
  featureTargetName,
  isFeatureMixRequest,
  targetFeatures,
} from "./feature-contributions";
import { RoundInspectorOutlet } from "./round-inspector";
import { UndoIcon } from "../stage-kit/icons";

type InputName = "allocation" | "seeds";
type Invalid = { field: InputName; message: string };
type RawInput = { field: InputName; text: string };
interface TargetMixPending {
  readonly selection: MixSelection;
  readonly quantity: MixQuantity;
  readonly raw: RawInput;
  readonly invalid: Invalid;
}

const targetMixPendingStates = new WeakMap<
  object,
  {
    readonly state: ReturnType<typeof signal<TargetMixPending | undefined>>;
    readonly discard: () => void;
  }
>();

function targetMixPendingState<Draft extends TargetDraft>(
  draft: StudioDraft<Draft>,
) {
  const existing = targetMixPendingStates.get(draft);
  if (existing) return existing;
  const state = signal<TargetMixPending | undefined>(undefined);
  function discard() {
    state.set(undefined);
  }
  const entry = { state, discard };
  targetMixPendingStates.set(draft, entry);
  return entry;
}

function sameSelection(a: MixSelection, b: MixSelection) {
  return a.range === b.range && a.payout === b.payout;
}

function ceilingPercent(
  value: AllocationFraction | null,
  fallback: number,
): number {
  if (!value) return fallback;
  const scaled = value.numerator * 100n;
  const ceil = (scaled + value.denominator - 1n) / value.denominator;
  return Math.max(1, Number(ceil));
}

function isTargetValid(
  ledger: LinesAllocationLedger,
  candidate: MixSelection,
): boolean {
  if (!Number.isInteger(candidate.range)) return false;
  if (candidate.range === -1) return candidate.payout === undefined;
  const range = ledger.ranges[candidate.range];
  if (!range) return false;
  if (candidate.payout === undefined) return true;
  return range.exacts.some((leaf) => leaf.payout === candidate.payout);
}

function TargetControls<Draft extends TargetDraft>({
  draft,
  selection,
}: {
  draft: StudioDraft<Draft>;
  selection: MixSelection;
}) {
  const revision = useStudioValue(draft.revision);
  const currentTarget = resolveActiveTargets(revision.value);
  const beforeTarget = resolveActiveTargets(revision.before);
  const input = currentTarget.mix;
  const wager = currentTarget.wager;
  const ledger = buildAllocationLedger(input, wager);
  const previous = buildAllocationLedger(beforeTarget.mix, beforeTarget.wager);
  const { range, payout } = selection;
  const parent = ledger.ranges[range];
  const bucket =
    range < 0
      ? ledger.zero
      : payout === undefined
        ? parent
        : parent?.exacts.find((leaf) => leaf.payout === payout);
  const definition =
    range < 0
      ? input.zero
      : payout === undefined
        ? input.ranges[range]
        : input.ranges[range]?.exacts.find((leaf) => leaf.payout === payout);
  const name =
    payout === undefined
      ? rangeLabel(ledger, range)
      : multiplier(payout) + " payout";
  const lockName = useId();
  const lockHint = useId();
  const pendingStore = targetMixPendingState(draft);
  const storedPending = useStudioValue(pendingStore.state);
  const matchesStored =
    storedPending !== undefined &&
    sameSelection(storedPending.selection, selection);
  const [quantity, setQuantity] = useState<MixQuantity>(() =>
    matchesStored ? storedPending.quantity : "chance",
  );
  const [localRaw, setLocalRaw] = useState<RawInput>();
  const raw = matchesStored ? storedPending.raw : localRaw;
  const invalid = matchesStored ? storedPending.invalid : undefined;
  const [newPayout, setNewPayout] = useState("");
  const [addError, setAddError] = useState("");
  const edit = useRef<{
    transaction: ReturnType<typeof draft.beginEdit>;
    base: Draft;
  } | null>(null);
  const slide = useRef<{
    pointerId: number;
    raw: RawInput | undefined;
    invalid: Invalid | undefined;
  } | null>(null);

  if (!bucket || !definition) return null;
  const locked = definition.share.kind === "locked";
  const metric =
    quantity === "chance" ? bucket.probability : bucket.contribution;
  const displayed = decimalText(metric, 100n);
  const seeds = bucket.minima.distinctSeeds ?? 0;
  const changes = [ledger.zero, ...ledger.ranges].flatMap((entry, position) => {
    const prior =
      position === 0 ? previous.zero : previous.ranges[position - 1];
    if (!prior) return [];
    const bucketRange = position - 1;
    const label = rangeLabel(ledger, bucketRange);
    const rows: {
      label: string;
      before: string;
      after: string;
      range: number;
      moved: boolean;
    }[] = [];
    if (!sameValue(prior.probability, entry.probability)) {
      rows.push({
        label,
        before: percent(prior.probability),
        after: percent(entry.probability),
        range: bucketRange,
        moved: bucketRange !== range,
      });
    }
    const beforeSeeds = prior.minima.distinctSeeds ?? 0;
    const afterSeeds = entry.minima.distinctSeeds ?? 0;
    if (beforeSeeds !== afterSeeds) {
      rows.push({
        label: label + " minimum seeds",
        before: beforeSeeds.toLocaleString(),
        after: afterSeeds.toLocaleString(),
        range: bucketRange,
        moved: bucketRange !== range,
      });
    }
    if (bucketRange === range && "exacts" in entry) {
      for (const leaf of entry.exacts) {
        const oldLeaf = previous.ranges[bucketRange]?.exacts.find(
          (candidate) => candidate.payout === leaf.payout,
        );
        if (oldLeaf && !sameValue(oldLeaf.probability, leaf.probability)) {
          rows.push({
            label: multiplier(leaf.payout) + " payout",
            before: percent(oldLeaf.probability),
            after: percent(leaf.probability),
            range: bucketRange,
            moved: bucketRange !== range || payout !== leaf.payout,
          });
        }
      }
    }
    return rows;
  });

  function start(label: string) {
    if (!edit.current?.transaction.active()) {
      edit.current = {
        transaction: draft.beginEdit(label),
        base: draft.revision.get().value,
      };
    }
    return edit.current;
  }

  function finish(cancel = false) {
    if (cancel) edit.current?.transaction.cancel();
    else edit.current?.transaction.commit();
    edit.current = null;
  }

  function setInvalidPending(
    nextRaw: RawInput | undefined,
    nextInvalid: Invalid | undefined,
  ) {
    if (nextInvalid && nextRaw) {
      pendingStore.state.set({
        selection,
        quantity,
        raw: nextRaw,
        invalid: nextInvalid,
      });
      draft.setPendingEdit({
        stage: "targets",
        section: "mix",
        inInspector: true,
        name: "target mix",
        discard: {
          label: "Discard",
          run: () => {
            slide.current = null;
            finish();
            setLocalRaw(undefined);
            pendingStore.discard();
          },
        },
      });
    } else {
      pendingStore.state.set(undefined);
      draft.setPending(false);
    }
  }

  function restore() {
    slide.current = null;
    finish();
    setLocalRaw(undefined);
    setInvalidPending(undefined, undefined);
  }

  function completeSlide(pointerId: number, canceled: boolean) {
    const previous = slide.current;
    if (previous?.pointerId !== pointerId) return;
    slide.current = null;
    finish(canceled);
    if (canceled) {
      setLocalRaw(previous.raw);
      setInvalidPending(previous.raw, previous.invalid);
    } else if (!invalid) {
      setLocalRaw(undefined);
    }
  }

  function update(field: InputName, text: string) {
    const gesture = start(
      field === "allocation" ? "Edit " + name : "Set minimum seeds for " + name,
    );
    const nextRaw: RawInput = { field, text };
    setLocalRaw(nextRaw);
    try {
      const baseTarget = resolveActiveTargets(gesture.base);
      const next =
        field === "allocation"
          ? editMix(
              baseTarget.mix,
              selection,
              quantity,
              quotient(decimalInput(text), fraction(100n)),
              baseTarget.wager,
            )
          : updateSeeds(baseTarget.mix, text, baseTarget.wager);
      gesture.transaction.update((value) => {
        const currentMix = resolveActiveTargets(value).mix;
        if (next === currentMix) return value;
        if (next === baseTarget.mix) return gesture.base;
        return withActiveTargets(value, next);
      });
      setInvalidPending(undefined, undefined);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setInvalidPending(nextRaw, { field, message: error.message });
    }
  }

  function updateSeeds(
    base: LinesAllocationInput,
    text: string,
    targetWager: bigint,
  ) {
    if (!/^\d{1,9}$/u.test(text.trim()))
      throw new RangeError("Enter a whole seed minimum from 0 to 999,999,999.");
    return changeMixSeeds(base, range, Number(text), targetWager);
  }

  function blur() {
    finish();
    if (!invalid) setLocalRaw(undefined);
  }

  const history = useStudioValue(draft.history);
  const canUndo = history.position > 0;
  const hitRate = mixHitRate(ledger);
  const sliderMax =
    quantity === "chance"
      ? ceilingPercent(hitRate, 100)
      : ceilingPercent(ledger.contribution, 100);
  const exact = payout !== undefined;
  const numericLabel =
    quantity === "chance" ? "Chance (% of paid rounds)" : "RTP points";
  const controlsLocked = range < 0 || locked;
  const showSlider = range >= 0;
  const editableMean =
    showSlider && !locked && !exact && parent
      ? mixRangeMean(input, parent, range, wager)
      : null;
  const unavailableContribution = !exact && !editableMean?.numerator;
  const subtitle = exact
    ? `${
        parent?.probability.numerator && parent.probability.numerator > 0n
          ? percent(quotient(bucket.probability, parent.probability))
          : "—"
      } of ${rangeLabel(ledger, range)}`
    : `Bucket ${range + 2} of ${ledger.ranges.length + 1}${
        parent
          ? ` · ${parent.exacts.length} exact payout${parent.exacts.length === 1 ? "" : "s"}`
          : ""
      }`;
  return (
    <div
      className="studio-mix-inspector studio-payout-inspector"
      data-tour="targets-inspector-controls"
      onKeyDown={(event) => {
        if (event.key === "Escape" && invalid) {
          event.preventDefault();
          restore();
        }
      }}
    >
      <div className="studio-mix-heading">
        <i style={{ backgroundColor: rangeColor(range) }} />
        <div>
          <h3 className="ui-heading">{name}</h3>
          <p className="ui-label">{subtitle}</p>
        </div>
      </div>
      <SegmentedRadioGroup<MixQuantity>
        ariaLabel="Edit quantity"
        className="studio-mix-mode"
        value={quantity}
        options={[
          {
            value: "chance",
            label: "Chance",
            disabled: controlsLocked || !!invalid,
          },
          ...(range >= 0
            ? [
                {
                  value: "contribution" as const,
                  label: "RTP share",
                  disabled:
                    controlsLocked || !!invalid || unavailableContribution,
                },
              ]
            : []),
        ]}
        onChange={(next) => {
          restore();
          setQuantity(next);
        }}
      />
      <div className="studio-payout-allocation-edit">
        <label className="studio-payout-field">
          {quantity === "chance" ? "Chance" : "RTP share"}
          <input
            aria-label={numericLabel}
            type="text"
            inputMode="decimal"
            value={
              raw?.field === "allocation"
                ? raw.text
                : displayed.replace(/^</u, "")
            }
            aria-invalid={invalid?.field === "allocation"}
            disabled={controlsLocked || invalid?.field === "seeds"}
            onChange={(event) =>
              update("allocation", event.currentTarget.value)
            }
            onBlur={blur}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </label>
        {showSlider && (
          <input
            type="range"
            aria-label={
              "Adjust " + (quantity === "chance" ? "chance" : "RTP share")
            }
            min="0"
            max={sliderMax}
            step="0.01"
            value={displayed.replace(/^</u, "")}
            disabled={locked || invalid?.field === "seeds"}
            onPointerDown={(event) => {
              if (event.button !== 0 || slide.current) return;
              // A pointer drag starts after any focused text edit is committed.
              finish();
              slide.current = {
                pointerId: event.pointerId,
                raw: invalid ? raw : undefined,
                invalid,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerUp={(event) => completeSlide(event.pointerId, false)}
            onPointerCancel={(event) => completeSlide(event.pointerId, true)}
            onLostPointerCapture={(event) =>
              completeSlide(event.pointerId, true)
            }
            onBlur={() => {
              if (!slide.current) blur();
            }}
            onChange={(event) => {
              update("allocation", event.currentTarget.value);
              if (!slide.current) finish();
            }}
          />
        )}
      </div>
      {range < 0 ? (
        <p className="studio-mix-expl">
          Fixed by the {percent(hitRate)} hit target.
        </p>
      ) : (
        <div className="studio-payout-lock-row">
          <div className="studio-payout-lock-control">
            <span className="ui-label" id={lockName}>
              Lock chance
            </span>
            <button
              type="button"
              role="switch"
              className={toggleClassName()}
              data-tour="targets-lock-button"
              disabled={!!invalid}
              aria-checked={locked}
              aria-labelledby={lockName}
              aria-describedby={locked ? lockHint : undefined}
              onClick={() => {
                restore();
                draft.edit((locked ? "Unlock " : "Lock ") + name, (value) => {
                  const resolved = resolveActiveTargets(value);
                  return withActiveTargets(
                    value,
                    lockMix(resolved.mix, selection, resolved.wager),
                  );
                });
              }}
            />
          </div>
          {locked && (
            <p className="studio-mix-expl" id={lockHint}>
              {exact
                ? "Keeps its share of the range. Turn off to edit it."
                : `Stays at ${percent(bucket.probability)} when other ranges change. Turn off to edit it.`}
            </p>
          )}
        </div>
      )}
      {!exact ? (
        <label className="studio-payout-field">
          Seeds minimum
          <input
            aria-label="Minimum unique seeds"
            type="text"
            inputMode="numeric"
            value={raw?.field === "seeds" ? raw.text : seeds}
            aria-invalid={invalid?.field === "seeds"}
            disabled={invalid?.field === "allocation"}
            onChange={(event) => update("seeds", event.currentTarget.value)}
            onBlur={blur}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </label>
      ) : (
        <p className="studio-mix-expl">
          Other exact payouts in this range stay fixed.
        </p>
      )}
      <div className="studio-payout-readout">
        <span className="ui-label">RTP share</span>
        <b>{decimalText(bucket.contribution, 100n)} pts</b>
        <span className="ui-label">
          of {decimalText(ledger.contribution, 100n)}
        </span>
      </div>
      <p className="studio-mix-expl">
        Auto-balance keeps {percent(ledger.contribution)} RTP and{" "}
        {percent(hitRate)} hits.{" "}
        {exact
          ? "Exact locks reserve a share within the range."
          : "Amber shows changed values."}
      </p>
      <div className="studio-preview-line studio-mix-delta" aria-live="polite">
        {invalid ? (
          <>
            <div className="studio-mix-feedback bad" role="alert">
              <p>{invalid.message} Showing the last valid mix.</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              wrap
              className="studio-preview-full"
              onClick={restore}
            >
              Restore valid values
            </Button>
          </>
        ) : changes.length > 0 ? (
          <>
            <div className="ui-eyebrow">Rebalanced by your last edit</div>
            <dl className="studio-mix-changes" aria-label="Changes to mix">
              {changes.map((change) => (
                <div key={change.label}>
                  <dt>
                    <i
                      style={{ backgroundColor: rangeColor(change.range) }}
                      aria-hidden="true"
                    />
                    {change.label}
                  </dt>
                  <dd>
                    <span>{change.before}</span>
                    {" → "}
                    <strong
                      className={change.moved ? "studio-mix-moved" : undefined}
                    >
                      {change.after}
                    </strong>
                  </dd>
                </div>
              ))}
            </dl>
            {canUndo && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  restore();
                  draft.undo();
                }}
              >
                <UndoIcon /> Undo edit
              </Button>
            )}
          </>
        ) : (
          <small>
            Valid edits apply immediately. Undo restores the whole edit.
          </small>
        )}
      </div>
      {!exact && range >= 0 && (
        <details className="studio-mix-add-disclosure">
          <summary>Add exact payout</summary>
          <form
            className="studio-mix-add"
            onSubmit={(event) => {
              event.preventDefault();
              try {
                const amount = decimalInput(newPayout);
                const key =
                  (amount.numerator * wagerUnits) / amount.denominator;
                draft.edit("Add " + multiplier(key) + " payout", (value) => {
                  const resolved = resolveActiveTargets(value);
                  return withActiveTargets(
                    value,
                    addExact(resolved.mix, range, key, resolved.wager),
                  );
                });
                setNewPayout("");
                setAddError("");
              } catch (error) {
                if (!(error instanceof RangeError)) throw error;
                setAddError(error.message);
              }
            }}
          >
            <label>
              New exact payout (×)
              <input
                type="text"
                inputMode="decimal"
                value={newPayout}
                onChange={(event) => {
                  setNewPayout(event.currentTarget.value);
                  setAddError("");
                }}
                disabled={!!invalid}
              />
            </label>
            <Button
              type="submit"
              variant="secondary"
              wrap
              disabled={!newPayout || !!invalid}
            >
              Add exact payout
            </Button>
            {addError && <p role="alert">{addError}</p>}
          </form>
        </details>
      )}
    </div>
  );
}

function FeatureTargetControls({
  draft,
  available,
  openStage,
  selection,
  inspect,
}: Pick<
  EditorProps<LinesDraft>,
  "draft" | "available" | "openStage" | "inspect"
> & {
  selection: "base" | "feature";
}) {
  const revision = useStudioValue(draft.revision);
  const currentTarget = resolveActiveTargets(revision.value);
  const ledger = buildAllocationLedger(currentTarget.mix, currentTarget.wager);
  const summary = featureContributionSummary(
    currentTarget.mix,
    ledger.contribution,
  );
  const pending = useStudioValue(draft.pending);
  const history = useStudioValue(draft.history);
  const features = targetFeatures(revision.value);
  const name = featureTargetName(features);
  const noFeatures = features.length === 0;
  const requests = currentTarget.mix.roundTargets ?? [];
  const full =
    requests.length >= maxRoundTargets && !requests.some(isFeatureMixRequest);
  const previous = resolveActiveTargets(revision.before);
  const previousLedger = buildAllocationLedger(previous.mix, previous.wager);
  const before = featureContributionSummary(
    previous.mix,
    previousLedger.contribution,
  );
  const rebalanced =
    (revision.label === "Set feature contribution" ||
      revision.label === "Clear feature contribution") &&
    (!sameValue(before.freeSpins, summary.freeSpins) ||
      before.shareSet !== summary.shareSet);
  const share = summary.shareSet ? summary.freeSpins : null;
  const previousShare = before.shareSet ? before.freeSpins : null;

  function editRules() {
    gameView(draft).set("Features");
    openStage("game");
  }

  const [frequencyText, setFrequencyText] = useState(() =>
    summary.frequency !== undefined
      ? String(Number(summary.frequency.toFixed(6)))
      : "150",
  );
  const [meanText, setMeanText] = useState(() =>
    summary.meanAward !== undefined ? decimalText(summary.meanAward) : "37.5",
  );

  const calculation = (() => {
    try {
      const freq = decimalInput(frequencyText);
      const mean = decimalInput(meanText);
      if (freq.numerator < freq.denominator) {
        return {
          ok: false as const,
          message: "Entry cadence must be at least 1 round.",
        };
      }
      const visits = fraction(freq.denominator, freq.numerator);
      const bonus = product(visits, mean);
      const total = ledger.contribution;
      if (total && lessThan(total, bonus)) {
        return {
          ok: false as const,
          message: `${name} cannot take more than ${decimalText(total, 100n)} RTP points. 1 in ${frequencyText} rounds at ${meanText}× takes ${decimalText(bonus, 100n)}.`,
        };
      }
      const base = total
        ? fraction(
            total.numerator * bonus.denominator -
              bonus.numerator * total.denominator,
            total.denominator * bonus.denominator,
          )
        : null;
      return {
        ok: true as const,
        visits,
        bonus,
        base,
      };
    } catch {
      return {
        ok: false as const,
        message: "Enter positive numbers for entry cadence and mean award.",
      };
    }
  })();

  const applied =
    calculation.ok &&
    summary.shareSet &&
    summary.visits !== undefined &&
    sameValue(calculation.visits, summary.visits) &&
    sameValue(calculation.bonus, summary.freeSpins);

  function applyFeatureTarget() {
    if (!calculation.ok || noFeatures || pending || full) return;
    const [request] = decodeRoundTargets([
      {
        label: `1/${frequencyText.trim()} entry chance · ${meanText.trim()}× average`,
        constraints: [
          { metric: "visits", relation: "=", value: calculation.visits },
          { metric: "bonus", relation: "=", value: calculation.bonus },
        ],
      },
    ]);
    if (!request) return;
    draft.edit("Set feature contribution", (value) => {
      const currentMix = resolveActiveTargets(value).mix;
      const remaining = (currentMix.roundTargets ?? []).filter(
        (entry) => !isFeatureMixRequest(entry),
      );
      return withActiveTargets(value, {
        ...currentMix,
        roundTargets: [...remaining, request],
      });
    });
  }

  const rulesAvailable = available.includes("game");
  if (selection === "base" || (noFeatures && !summary.targeted)) {
    return (
      <div className="studio-mix-inspector studio-feature-inspector">
        <FeatureInspectorHeading name="Base game" detail="Every paid round" />
        <FeaturePoints label="RTP share" value={summary.base} />
        <p className="studio-mix-expl">
          {noFeatures
            ? "With no features, the base game earns every return."
            : "The base game takes what the features leave. Change the feature target or the overall RTP to move it."}
        </p>
        {(!noFeatures || summary.targeted) && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => inspect({ kind: "feature-target", id: "feature" })}
          >
            Edit {name} target
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => targetView(draft).set("mix")}
        >
          Change overall RTP in Payout mix
        </Button>
      </div>
    );
  }

  return (
    <div className="studio-mix-inspector studio-feature-inspector">
      <FeatureInspectorHeading
        name={name}
        feature
        detail={
          features.length > 1
            ? features.map(({ name: label }) => label).join(" and ") +
              " together"
            : features[0]?.entry
        }
      />
      {noFeatures ? (
        <>
          <p className="studio-mix-feedback bad" role="status">
            This game has no features.
          </p>
          <FeaturePoints label="Saved RTP target" value={share} />
        </>
      ) : (
        <>
          <div className="studio-feature-inspector-fields">
            <label>
              <span>One entry per</span>
              <input
                aria-label="One entry per N rounds"
                type="number"
                data-tour="targets-feature-frequency"
                min="1"
                step="any"
                value={frequencyText}
                disabled={pending}
                onChange={(event) =>
                  setFrequencyText(event.currentTarget.value)
                }
              />
              <span>rounds</span>
            </label>
            <label>
              <span>Average award</span>
              <input
                aria-label="Mean feature award ×"
                type="number"
                data-tour="targets-feature-mean"
                min="0"
                step="any"
                value={meanText}
                disabled={pending}
                aria-invalid={!calculation.ok}
                onChange={(event) => setMeanText(event.currentTarget.value)}
              />
            </label>
          </div>
          {calculation.ok ? (
            <div role="status" className="studio-feature-preview">
              <div>
                <span className="ui-eyebrow">
                  {applied ? "Applied target" : "Preview"}
                </span>
                {!applied && <Chip>Not applied</Chip>}
              </div>
              <FeaturePoints label="RTP share" value={calculation.bonus} />
              <FeaturePoints label="Base game" value={calculation.base} />
            </div>
          ) : (
            <p className="studio-mix-feedback bad" role="status">
              {calculation.message}
            </p>
          )}
          {full && (
            <p className="ui-label">
              Remove a round target to add a feature target.
            </p>
          )}
          <Button
            type="button"
            data-tour="targets-feature-apply"
            variant="secondary"
            disabled={!calculation.ok || pending || full || applied}
            onClick={applyFeatureTarget}
          >
            Apply feature target
          </Button>
        </>
      )}
      {rebalanced && (
        <div className="studio-feature-inspector-fields">
          <h4 className="ui-eyebrow">Rebalanced by your last edit</h4>
          <div className="studio-feature-rebalance">
            <p>
              <i
                style={{ backgroundColor: contributionColor(true) }}
                aria-hidden="true"
              />
              {name}
              <span>
                {percent(previousShare)} → <b>{percent(share)}</b>
              </span>
            </p>
            <p>
              <i
                style={{ backgroundColor: contributionColor(false) }}
                aria-hidden="true"
              />
              Base game
              <span>
                {percent(before.base)} →{" "}
                <b
                  className={
                    before.base &&
                    summary.base &&
                    !sameValue(before.base, summary.base)
                      ? "studio-mix-moved"
                      : undefined
                  }
                >
                  {percent(summary.base)}
                </b>
              </span>
            </p>
          </div>
          <div className="studio-feature-undo">
            <Button
              type="button"
              variant="secondary"
              onClick={draft.undo}
              disabled={pending || history.position === 0}
            >
              Undo edit
            </Button>
            <span className="ui-label">Overall RTP did not move.</span>
          </div>
        </div>
      )}
      {rulesAvailable && (
        <Button type="button" variant="secondary" onClick={editRules}>
          {noFeatures ? "Add a feature" : "Edit feature rules"}
        </Button>
      )}
      {summary.targeted && (
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => clearFeatureTarget(draft)}
        >
          Clear feature target
        </Button>
      )}
    </div>
  );
}

function FeatureInspectorHeading({
  name,
  detail,
  feature = false,
}: {
  name: string;
  detail?: string | undefined;
  feature?: boolean;
}) {
  return (
    <div className="studio-feature-inspector-head">
      <i
        className="studio-feature-inspector-swatch"
        aria-hidden="true"
        style={{ backgroundColor: contributionColor(feature) }}
      />
      <div>
        <h3 className="ui-heading">{name}</h3>
        {detail && <p className="ui-label">{detail}</p>}
      </div>
    </div>
  );
}

function FeaturePoints({
  label,
  value,
}: {
  label: string;
  value: AllocationFraction | null;
}) {
  return (
    <div className="studio-feature-inspector-total">
      <span className="ui-label">{label}</span>
      <strong>{value ? `${decimalText(value, 100n)} pts` : "—"}</strong>
    </div>
  );
}

export function TargetInspector({
  draft,
  available,
  openStage,
  inspect,
}: EditorProps<LinesDraft>) {
  const view = useStudioValue(targetView(draft));
  const selection = useStudioValue(draft.selection);
  const revision = useStudioValue(draft.revision);
  const currentTarget = resolveActiveTargets(revision.value);
  const ledger = buildAllocationLedger(currentTarget.mix, currentTarget.wager);
  const defaultRange =
    ledger.ranges.length > 1 ? 1 : ledger.ranges.length > 0 ? 0 : -1;
  const candidate = selectedTarget(selection);
  const validCandidate =
    candidate !== undefined && isTargetValid(ledger, candidate);
  const target = validCandidate ? candidate : { range: defaultRange };
  const modeScope = currentTarget.active?.id ?? "base";
  const controlKey =
    validCandidate && selection?.kind === "target"
      ? `${modeScope}:${selection.id}`
      : `${modeScope}:initial:${defaultRange}`;
  if (view === "features") {
    if (selection?.kind.startsWith("round-"))
      return (
        <RoundInspectorOutlet
          draft={draft}
          fallback={
            selection.kind === "round-payout" ||
            selection.kind === "round-range"
              ? "Replay seeds to inspect a payout."
              : "Choose a round target or check seeds to see details."
          }
        />
      );
    const summary = featureContributionSummary(
      currentTarget.mix,
      ledger.contribution,
    );
    return (
      <FeatureTargetControls
        key={`${modeScope}:${summary.visits?.numerator}/${summary.visits?.denominator}:${summary.shareSet}:${summary.freeSpins.numerator}/${summary.freeSpins.denominator}`}
        selection={
          selection?.kind === "feature-target" && selection.id === "base"
            ? "base"
            : "feature"
        }
        inspect={inspect}
        draft={draft}
        available={available}
        openStage={openStage}
      />
    );
  }
  return (
    <div data-tour="targets-inspector-shell">
      <TargetControls key={controlKey} draft={draft} selection={target} />
    </div>
  );
}
