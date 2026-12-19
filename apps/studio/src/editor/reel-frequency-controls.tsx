import { useState } from "react";
import type { FormEvent } from "react";
import { maxCellWeight } from "../round-contract/independent";
import type { StudioDraft } from "../model/draft";
import { draftActiveCellCount, reelHeightFor } from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  editModeSection,
  linesMode,
  modeEditLabel,
} from "../model/mode-overrides";
import {
  countStops,
  maxReelLength,
  reelConstraints,
} from "../model/reel-constraints";
import { cellWeightRows } from "../model/reel-source";
import {
  clearArrangementLimits,
  hasArrangementLimits,
  regenerateReel,
  reelWeightRows,
} from "../model/reel-weighting";
import type { ReelWeight } from "../model/reel-weighting";

interface Props {
  draft: StudioDraft<LinesDraft>;
  value: LinesDraft;
  modeId?: string;
  readOnly?: boolean;
  pending: boolean;
  reel: number;
  onCloseSourceSetup?: () => void;
}

const percent = (count: number, total: number) =>
  total > 0 ? `${((100 * count) / total).toFixed(2)}%` : "—";

export function ReelFrequencyControls({
  draft,
  value,
  modeId = linesMode.id,
  readOnly = false,
  pending,
  reel,
  onCloseSourceSetup,
}: Props) {
  const settingUpSource = onCloseSourceSetup !== undefined;
  const independent = value.source === "independent" || settingUpSource;
  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const strip = value.strips[reel] ?? [];
  const initial = independent
    ? Object.fromEntries(cellWeightRows(value))
    : Object.fromEntries(
        reelWeightRows(value, reel).map((row) => [row.symbolId, row.weight]),
      );
  const [weights, setWeights] = useState(initial);
  const [arrangement, setArrangement] = useState(() =>
    reelWeightRows(value, reel),
  );
  const [selected, setSelected] = useState(symbols[0]?.id ?? "");
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState(false);
  const rule = arrangement.find(({ symbolId }) => symbolId === selected);
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
  const appliedTotal = Object.values(initial).reduce(
    (sum, weight) => sum + weight,
    0,
  );
  const reelHeight = reelHeightFor(value, reel);
  const activeCellCount = draftActiveCellCount(value);
  const locks = reelConstraints(value, reel).counts;
  const appliedLimits =
    !independent &&
    value.reelWeights
      ?.find((entry) => entry.reel === reel)
      ?.rows.some((row) => hasArrangementLimits(row, reelHeight));

  function restoreInputs() {
    setWeights(initial);
    setArrangement(reelWeightRows(value, reel));
    setProblem("");
    setEditing(false);
  }

  function markPending() {
    if (editing) return;
    setEditing(true);
    draft.setPending(true, "game", restoreInputs);
  }

  function changeRule(
    key: "minSeparation" | "maxStack" | "maxVisible",
    number: number,
  ) {
    markPending();
    setArrangement((rows) =>
      rows.map((row): ReelWeight =>
        row.symbolId === selected ? { ...row, [key]: number } : row,
      ),
    );
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || (draft.pending.get() && !editing)) return;
    try {
      if (total === 0)
        throw new Error("Enter at least one positive relative weight.");
      const baseLabel = settingUpSource
        ? "Switch to independent cells"
        : independent
          ? "Apply independent weights"
          : `Regenerate reel ${reel + 1}`;
      draft.edit(
        modeEditLabel(draft.revision.get().value, modeId, baseLabel),
        (current) =>
          editModeSection(current, modeId, "reels", (modeDraft) =>
            independent
              ? {
                  ...modeDraft,
                  source: "independent",
                  cellWeights: symbols.map(({ id }) => [id, weights[id] ?? 0]),
                }
              : regenerateReel(
                  modeDraft,
                  reel,
                  arrangement.map((row) => ({
                    ...row,
                    weight: weights[row.symbolId] ?? 0,
                  })),
                ),
          ),
      );
      setProblem("");
      setEditing(false);
      if (editing) draft.setPending(false);
      if (onCloseSourceSetup) {
        if (draft.selection.get()?.kind === "reel-stop") draft.select(null);
        onCloseSourceSetup();
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setProblem(error.message);
    }
  }

  return (
    <form onSubmit={apply}>
      <fieldset disabled={readOnly || (pending && !editing)}>
        <legend>
          {settingUpSource
            ? "Set independent weights"
            : independent
              ? "Independent weights"
              : `Reel ${reel + 1} frequencies`}
        </legend>
        {settingUpSource && (
          <p role="status">
            Set at least one weight above zero to switch to independent cells.
          </p>
        )}
        <p className="studio-symbol-note">
          {independent
            ? `Each of the ${activeCellCount} ${activeCellCount === 1 ? "active cell" : "active cells"} draws separately from the same weights.`
            : "Regenerate unlocked stops at the current length. Position and count locks can change the achieved shares."}
        </p>
        <div className="studio-reel-fields">
          {symbols.map(({ id, name }) => {
            const count = countStops(strip, id);
            const locked = locks.some(({ symbolId }) => symbolId === id);
            return (
              <div className="studio-reel-frequency" key={id}>
                <label className="studio-reel-field">
                  {name} weight
                  <input
                    type="number"
                    min={0}
                    max={maxCellWeight}
                    step={1}
                    required
                    value={weights[id] ?? 0}
                    onChange={(event) => {
                      markPending();
                      const weight = event.target.valueAsNumber || 0;
                      setWeights((prior) => ({
                        ...prior,
                        [id]: weight,
                      }));
                    }}
                  />
                </label>
                <small>Requested {percent(weights[id] ?? 0, total)}</small>
                {!settingUpSource && (
                  <small>
                    {independent
                      ? `Applied ${percent(initial[id] ?? 0, appliedTotal)}`
                      : `Achieved ${count}/${strip.length} (${percent(count, strip.length)})${locked ? " · count locked" : ""}`}
                  </small>
                )}
              </div>
            );
          })}
        </div>
        {!independent && rule && (
          <>
            <label className="studio-reel-field">
              Arrangement symbol
              <select
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
              >
                {symbols.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <div className="studio-reel-fields">
              <label className="studio-reel-field">
                Minimum stops between matches
                <input
                  type="number"
                  min={0}
                  max={maxReelLength - 1}
                  step={1}
                  required
                  value={rule.minSeparation}
                  onChange={(event) =>
                    changeRule("minSeparation", event.target.valueAsNumber || 0)
                  }
                />
              </label>
              <label className="studio-reel-field">
                Maximum stack
                <input
                  type="number"
                  min={1}
                  max={maxReelLength}
                  step={1}
                  required
                  value={rule.maxStack}
                  onChange={(event) =>
                    changeRule("maxStack", event.target.valueAsNumber || 0)
                  }
                />
              </label>
              <label className="studio-reel-field">
                Maximum in {reelHeight} visible{" "}
                {reelHeight === 1 ? "row" : "rows"}
                <input
                  type="number"
                  min={0}
                  max={reelHeight}
                  step={1}
                  required
                  value={rule.maxVisible}
                  onChange={(event) =>
                    changeRule("maxVisible", event.target.valueAsNumber || 0)
                  }
                />
              </label>
            </div>
            <p className="studio-symbol-note">
              Regeneration applies these limits to later edits on this reel,
              including across the wrap seam.
            </p>
          </>
        )}
        <button
          type="submit"
          className="studio-preview-soft studio-preview-full"
        >
          {settingUpSource
            ? "Apply weights and switch source"
            : independent
              ? "Apply weights"
              : "Regenerate unlocked stops"}
        </button>
        {onCloseSourceSetup && (
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => {
              if (editing) draft.discardPending();
              onCloseSourceSetup();
            }}
          >
            Cancel source change
          </button>
        )}
        {appliedLimits && (
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            disabled={pending}
            onClick={() =>
              draft.edit(
                modeEditLabel(
                  draft.revision.get().value,
                  modeId,
                  `Clear reel ${reel + 1} arrangement limits`,
                ),
                (current) =>
                  editModeSection(current, modeId, "reels", (modeDraft) =>
                    clearArrangementLimits(modeDraft, reel),
                  ),
              )
            }
          >
            Clear arrangement limits
          </button>
        )}
        {editing && !settingUpSource && (
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => draft.discardPending()}
          >
            Restore applied frequencies
          </button>
        )}
        {problem && <p role="alert">{problem}</p>}
      </fieldset>
    </form>
  );
}
