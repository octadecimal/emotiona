import { useRef, useState } from "react";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import type { EditorProps, Stage } from "../model/registry";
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
import { decodeRoundTargets } from "../model/round-target-intent";
import { UndoIcon } from "../stage-kit/icons";

type InputName = "allocation" | "seeds";
type Invalid = { field: InputName; message: string };
type RawInput = { field: InputName; text: string };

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
  const [quantity, setQuantity] = useState<MixQuantity>("chance");
  const [raw, setRaw] = useState<RawInput>();
  const [invalid, setInvalid] = useState<Invalid>();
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

  function restore() {
    slide.current = null;
    finish();
    setRaw(undefined);
    setInvalid(undefined);
    draft.setPending(false);
  }

  function completeSlide(pointerId: number, canceled: boolean) {
    const previous = slide.current;
    if (previous?.pointerId !== pointerId) return;
    slide.current = null;
    finish(canceled);
    if (canceled) {
      setRaw(previous.raw);
      setInvalid(previous.invalid);
      draft.setPending(!!previous.invalid, "targets");
    } else if (!invalid) {
      setRaw(undefined);
    }
  }

  function update(field: InputName, text: string) {
    const gesture = start(
      field === "allocation" ? "Edit " + name : "Set minimum seeds for " + name,
    );
    setRaw({ field, text });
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
      setInvalid(undefined);
      draft.setPending(false);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setInvalid({ field, message: error.message });
      draft.setPending(true, "targets");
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
    if (!invalid) setRaw(undefined);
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
  const showSlider = range >= 0 && !locked;
  const editableMean =
    showSlider && !exact && parent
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
      <div
        className="studio-mix-mode"
        role="group"
        aria-label="Edit quantity"
        data-locked={controlsLocked ? "true" : undefined}
      >
        <button
          type="button"
          className={
            quantity === "chance"
              ? "studio-preview-soft"
              : "studio-preview-outline"
          }
          aria-pressed={quantity === "chance"}
          disabled={controlsLocked || !!invalid}
          onClick={() => {
            restore();
            setQuantity("chance");
          }}
        >
          Chance
        </button>
        {range >= 0 && (
          <button
            type="button"
            className={
              quantity === "contribution"
                ? "studio-preview-soft"
                : "studio-preview-outline"
            }
            aria-pressed={quantity === "contribution"}
            disabled={controlsLocked || !!invalid || unavailableContribution}
            onClick={() => {
              restore();
              setQuantity("contribution");
            }}
          >
            RTP share
          </button>
        )}
      </div>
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
            disabled={invalid?.field === "seeds"}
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
        <div className="studio-payout-lock-control">
          <span className="ui-label">Lock chance</span>
          <button
            type="button"
            className="studio-preview-outline studio-preview-full studio-mix-lock"
            data-tour="targets-lock-button"
            disabled={!!invalid}
            aria-pressed={locked}
            aria-label={
              (locked ? "Unlock " : "Lock ") +
              (exact ? "conditional chance" : "range chance")
            }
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
          >
            {locked && <span aria-hidden="true">◆ </span>}
            {locked ? "Locked" : "Free"}
          </button>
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
            <button
              type="button"
              className="studio-preview-outline studio-preview-full"
              onClick={restore}
            >
              Restore valid values
            </button>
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
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  restore();
                  draft.undo();
                }}
              >
                <UndoIcon /> Undo edit
              </button>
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
            <button
              type="submit"
              className="studio-preview-outline"
              disabled={!newPayout || !!invalid}
            >
              Add exact payout
            </button>
            {addError && <p role="alert">{addError}</p>}
          </form>
        </details>
      )}
    </div>
  );
}

function isFeatureMixRequest(request: {
  constraints: readonly { scope?: unknown; metric: string; relation: string }[];
}) {
  return (
    request.constraints.length > 0 &&
    request.constraints.every(
      (c) =>
        !c.scope &&
        c.relation === "=" &&
        (c.metric === "visits" || c.metric === "bonus"),
    )
  );
}

function FeatureTargetControls<Draft extends TargetDraft>({
  draft,
  available,
  openStage,
}: {
  draft: StudioDraft<Draft>;
  available: readonly Stage[];
  openStage: (stage: Stage) => void;
}) {
  const revision = useStudioValue(draft.revision);
  const currentTarget = resolveActiveTargets(revision.value);
  const ledger = buildAllocationLedger(currentTarget.mix, currentTarget.wager);
  const summary = featureContributionSummary(
    currentTarget.mix,
    ledger.contribution,
  );
  const [frequencyText, setFrequencyText] = useState(() =>
    summary.frequency !== undefined
      ? String(Number(summary.frequency.toFixed(4)))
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
          message: `Use valid inputs. Free spins cannot consume more than ${decimalText(total, 100n)} RTP points.`,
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
        label: `Free spins ${percent(bonus)} · Base game ${percent(base)}`,
      };
    } catch {
      return {
        ok: false as const,
        message: "Enter positive numbers for entry cadence and mean award.",
      };
    }
  })();

  function applyFeatureTarget() {
    if (!calculation.ok) return;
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
    draft.edit("Set Free Spins contribution", (value) => {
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

  function clearFeatureTarget() {
    draft.edit("Clear Free Spins contribution", (value) => {
      const currentMix = resolveActiveTargets(value).mix;
      const remaining = (currentMix.roundTargets ?? []).filter(
        (entry) => !isFeatureMixRequest(entry),
      );
      const { cap, zero, ranges } = currentMix;
      return withActiveTargets(value, {
        cap,
        zero,
        ranges,
        ...(remaining.length ? { roundTargets: remaining } : {}),
      });
    });
  }

  return (
    <div className="studio-mix-inspector">
      <h3>Free spins</h3>
      <p className="studio-mix-expl">
        Change one input and see the required base game contribution.
      </p>
      <label>
        One entry per N rounds
        <input
          type="number"
          data-tour="targets-feature-frequency"
          min="1"
          step="1"
          value={frequencyText}
          onChange={(event) => setFrequencyText(event.currentTarget.value)}
        />
      </label>
      <label>
        Mean feature award ×
        <input
          type="number"
          data-tour="targets-feature-mean"
          min="0"
          step="any"
          value={meanText}
          onChange={(event) => setMeanText(event.currentTarget.value)}
        />
      </label>
      <div
        className={`studio-mix-feedback${calculation.ok ? "" : " bad"}`}
        role="status"
      >
        {calculation.ok ? calculation.label : calculation.message}
      </div>
      <button
        type="button"
        data-tour="targets-feature-apply"
        className="studio-preview-outline studio-preview-full"
        disabled={!calculation.ok}
        onClick={applyFeatureTarget}
      >
        Apply feature target
      </button>
      {summary.targeted && (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={clearFeatureTarget}
        >
          Clear feature target
        </button>
      )}
      {available.includes("game") && (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={() => {
            gameView(draft as unknown as StudioDraft<LinesDraft>).set(
              "Features",
            );
            openStage("game");
          }}
        >
          Edit feature rules
        </button>
      )}
    </div>
  );
}

export function TargetInspector<Draft extends TargetDraft>({
  draft,
  available,
  openStage,
}: EditorProps<Draft>) {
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
    return (
      <FeatureTargetControls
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
