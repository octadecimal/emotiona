import { useRef, useState } from "react";
import { useStudioValue } from "../studio-preview/draft";
import type { StudioDraft } from "../studio-preview/draft";
import type { EditorProps } from "../studio-preview/registry";
import { fraction, quotient } from "./allocation-fraction";
import { buildAllocationLedger } from "./lines-allocation";
import type { LinesAllocationInput } from "./lines-allocation";
import {
  addExact,
  changeMixSeeds,
  editMix,
  lockMix,
  mixRangeMean,
  sameValue,
} from "./live-mix";
import type { MixQuantity, MixSelection } from "./live-mix";
import {
  decimalInput,
  decimalText,
  multiplier,
  percent,
  rangeColor,
  rangeLabel,
  selectedTarget,
} from "./live-mix-display";
import type { TargetDraft } from "./live-mix-display";
import { wagerUnits } from "./live-mix-starter";

type InputName = "allocation" | "seeds";
type Invalid = { field: InputName; message: string };
type RawInput = { field: InputName; text: string };

function TargetControls<Draft extends TargetDraft>({
  draft,
  selection,
}: {
  draft: StudioDraft<Draft>;
  selection: MixSelection;
}) {
  const revision = useStudioValue(draft.revision);
  const input = revision.value.targets;
  const ledger = buildAllocationLedger(input);
  const previous = buildAllocationLedger(revision.before.targets);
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
    const label = rangeLabel(ledger, position - 1);
    const rows = [];
    if (!sameValue(prior.probability, entry.probability)) {
      rows.push({
        label,
        before: percent(prior.probability),
        after: percent(entry.probability),
      });
    }
    const beforeSeeds = prior.minima.distinctSeeds ?? 0;
    const afterSeeds = entry.minima.distinctSeeds ?? 0;
    if (beforeSeeds !== afterSeeds) {
      rows.push({
        label: label + " minimum seeds",
        before: beforeSeeds.toLocaleString(),
        after: afterSeeds.toLocaleString(),
      });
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
      const next =
        field === "allocation"
          ? editMix(
              gesture.base.targets,
              selection,
              quantity,
              quotient(decimalInput(text), fraction(100n)),
            )
          : updateSeeds(gesture.base.targets, text);
      gesture.transaction.update((value) => {
        if (next === value.targets) return value;
        if (next === gesture.base.targets) return gesture.base;
        return { ...value, targets: next };
      });
      setInvalid(undefined);
      draft.setPending(false);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setInvalid({ field, message: error.message });
      draft.setPending(true, "targets");
    }
  }

  function updateSeeds(base: LinesAllocationInput, text: string) {
    if (!/^\d{1,9}$/u.test(text.trim()))
      throw new RangeError("Enter a whole seed minimum from 0 to 999,999,999.");
    return changeMixSeeds(base, range, Number(text));
  }

  function blur() {
    finish();
    if (!invalid) setRaw(undefined);
  }

  const exact = payout !== undefined;
  const numericLabel =
    quantity === "chance" ? "Chance (% of paid rounds)" : "RTP points";
  const showAllocation = range >= 0 && !locked;
  const editableMean =
    showAllocation && !exact && parent
      ? mixRangeMean(input, parent, range)
      : null;
  const unavailableContribution = !exact && !editableMean?.numerator;
  return (
    <div
      className="studio-mix-inspector"
      onKeyDown={(event) => {
        if (event.key === "Escape" && invalid) {
          event.preventDefault();
          restore();
        }
      }}
    >
      <h3>
        <i style={{ backgroundColor: rangeColor(range) }} />
        {name}
      </h3>
      <dl className="studio-mix-details">
        <div>
          <dt>Round chance</dt>
          <dd>{percent(bucket.probability)}</dd>
        </div>
        <div>
          <dt>Mean return</dt>
          <dd>{bucket.mean ? decimalText(bucket.mean) + "×" : "—"}</dd>
        </div>
        <div>
          <dt>RTP points</dt>
          <dd>{decimalText(bucket.contribution, 100n)}</dd>
        </div>
        {exact && (
          <div>
            <dt>Share of range</dt>
            <dd>
              {parent?.probability.numerator &&
              parent.probability.numerator > 0n
                ? percent(quotient(bucket.probability, parent.probability))
                : "—"}
            </dd>
          </div>
        )}
      </dl>
      {showAllocation && (
        <>
          <div
            className="studio-preview-actions"
            role="group"
            aria-label="Edit quantity"
          >
            {(["chance", "contribution"] as const).map((unit) => (
              <button
                key={unit}
                type="button"
                aria-pressed={quantity === unit}
                disabled={
                  !!invalid ||
                  (unit === "contribution" && unavailableContribution)
                }
                onClick={() => {
                  restore();
                  setQuantity(unit);
                }}
              >
                {unit === "chance" ? "Chance" : "RTP share"}
              </button>
            ))}
          </div>
          <label>
            {numericLabel}
            <input
              type="text"
              inputMode="decimal"
              value={
                raw?.field === "allocation"
                  ? raw.text
                  : displayed.replace(/^</u, "")
              }
              aria-invalid={invalid?.field === "allocation"}
              disabled={invalid?.field === "seeds"}
              onChange={(event) =>
                update("allocation", event.currentTarget.value)
              }
              onBlur={blur}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </label>
          <input
            type="range"
            aria-label={
              "Adjust " + (quantity === "chance" ? "chance" : "RTP share")
            }
            min="0"
            max={quantity === "chance" ? 35 : 96}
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
        </>
      )}
      {range < 0 ? (
        <p>Fixed by the 35% hit target.</p>
      ) : (
        <button
          type="button"
          disabled={!!invalid}
          aria-pressed={locked}
          onClick={() => {
            restore();
            draft.edit((locked ? "Unlock " : "Lock ") + name, (value) => ({
              ...value,
              targets: lockMix(value.targets, selection),
            }));
          }}
        >
          {(locked ? "Unlock " : "Lock ") +
            (exact ? "conditional chance" : "range chance")}
        </button>
      )}
      {!exact && (
        <label>
          Minimum unique seeds
          <input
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
      )}
      {invalid && (
        <div className="studio-mix-error" role="alert">
          <p>{invalid.message} Showing the last valid mix.</p>
          <button type="button" onClick={restore}>
            Restore valid values
          </button>
        </div>
      )}
      <p>
        Auto-balance keeps 96% RTP and 35% hits.{" "}
        {exact
          ? "Exact locks reserve a share within the range."
          : "Amber shows changed values."}
      </p>
      {changes.length > 0 && (
        <dl
          className="studio-mix-details studio-mix-changes"
          aria-label="Changes to mix"
        >
          {changes.map((change) => (
            <div key={change.label}>
              <dt>{change.label}</dt>
              <dd>
                {change.before} → {change.after}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!exact && range >= 0 && (
        <form
          className="studio-mix-add"
          onSubmit={(event) => {
            event.preventDefault();
            try {
              const amount = decimalInput(newPayout);
              const key = (amount.numerator * wagerUnits) / amount.denominator;
              draft.edit("Add " + multiplier(key) + " payout", (value) => ({
                ...value,
                targets: addExact(value.targets, range, key),
              }));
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
          <button type="submit" disabled={!newPayout || !!invalid}>
            Add exact payout
          </button>
          {addError && <p role="alert">{addError}</p>}
        </form>
      )}
    </div>
  );
}

export function TargetInspector<Draft extends TargetDraft>({
  draft,
}: EditorProps<Draft>) {
  const selection = useStudioValue(draft.selection);
  const target = selectedTarget(selection) ?? { range: 1 };
  return (
    <TargetControls
      key={selection?.kind === "target" ? selection.id : "initial"}
      draft={draft}
      selection={target}
    />
  );
}
