import { Button } from "@slotbench/ui/button";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { isCategoryAudible, unlockAudio } from "../../preferences/sound-engine";
import { emitTourEvent } from "../../stage-kit/signals";
import {
  generationMessage,
  legacyMaxSeedBudget,
  maxRetainedSeeds,
  maxSeedBudget,
  missingGeneration,
} from "../../runs/client";
import { defaultExtensionBudget, legacyMaxRetainedSeeds } from "../recovery";
import { formatCompactSeedCount, formatRunLabels } from "../../runs/run-label";
import {
  useGenerationSelection,
  verifyGenerationSelection,
} from "../../runs/selection";
import type { SavedGenerationRun } from "../../runs/selection";
import { presetOrder, presets } from "./presets";
import type { Budget, Extension, Preset, PresetName } from "./presets";

export function validBudget(budget: Budget) {
  return (
    Number.isInteger(budget.seedBudget) &&
    budget.seedBudget >= 1 &&
    budget.seedBudget <= maxSeedBudget &&
    Number.isInteger(budget.maxRetained) &&
    budget.maxRetained >= 1 &&
    budget.maxRetained <= Math.min(budget.seedBudget, maxRetainedSeeds) &&
    Number.isInteger(budget.seconds) &&
    budget.seconds >= 1 &&
    budget.seconds <= 900
  );
}

export interface BudgetDraftState {
  readonly customMode: boolean;
  readonly customBudget: Budget;
  readonly approvedRevision: number | undefined;
  readonly setCustomMode: (next: boolean) => void;
  readonly setCustomBudget: (next: Budget) => void;
  readonly setApprovedRevision: (next: number | undefined) => void;
}

export function RailBudgetForm({
  slotStart,
  source,
  busy,
  selectedPreset,
  onSelectPreset,
  budgetDraft,
  start,
  extend,
  clear,
  roundTargetsRevision,
  retainedFloor = 0,
}: {
  slotStart?: boolean | undefined;
  source?: Extension | undefined;
  busy: boolean;
  selectedPreset: PresetName;
  onSelectPreset: (preset: PresetName) => void;
  budgetDraft?: BudgetDraftState | undefined;
  start: (budget: Budget, approvedRevision?: number) => void;
  extend: (
    source: Extension,
    budget: Budget,
    approvedRevision?: number,
  ) => void;
  clear?: (() => void) | undefined;
  roundTargetsRevision?: number | undefined;
  retainedFloor?: number;
}) {
  const [localApprovedRevision, setLocalApprovedRevision] = useState<number>();
  const approvedRevision =
    !source && budgetDraft
      ? budgetDraft.approvedRevision
      : localApprovedRevision;
  const setApprovedRevision =
    !source && budgetDraft
      ? budgetDraft.setApprovedRevision
      : setLocalApprovedRevision;
  const payoutOnly = roundTargetsRevision !== undefined;
  const payoutOnlyApproved =
    payoutOnly && approvedRevision === roundTargetsRevision;
  const [localCustomMode, setLocalCustomMode] = useState<boolean>(
    Boolean(source),
  );
  const customMode =
    !source && budgetDraft ? budgetDraft.customMode : localCustomMode;
  const setCustomMode =
    !source && budgetDraft ? budgetDraft.setCustomMode : setLocalCustomMode;
  const preset: Preset = source || customMode ? "Custom" : selectedPreset;
  const isLegacy = source?.retentionPolicy === "global-limit";
  const seedCeiling = isLegacy ? legacyMaxSeedBudget : maxSeedBudget;
  const retainedCeiling = isLegacy ? legacyMaxRetainedSeeds : maxRetainedSeeds;
  const retainedOnly = source?.failure === "retained_outcomes";
  const [localCustom, setLocalCustom] = useState<Budget>(() => {
    if (!source) {
      const p = presets[selectedPreset];
      return {
        seedBudget: p.seedBudget,
        maxRetained: p.maxRetained,
        seconds: p.seconds,
      };
    }
    return defaultExtensionBudget(source, presets.Standard.seconds);
  });
  const custom =
    !source && budgetDraft ? budgetDraft.customBudget : localCustom;
  const setCustom =
    !source && budgetDraft ? budgetDraft.setCustomBudget : setLocalCustom;

  const budget: Budget =
    preset === "Custom"
      ? custom
      : {
          seedBudget: presets[preset].seedBudget,
          maxRetained: presets[preset].maxRetained,
          seconds: presets[preset].seconds,
        };
  const seedMinimum = source?.seedCount ?? 1;
  const retainedMinimum = source?.maxRetained ?? 1;
  const floorBlocked = !isLegacy && retainedFloor > budget.maxRetained;
  const canSubmit =
    !floorBlocked &&
    budget.seedBudget >= seedMinimum &&
    budget.seedBudget <= seedCeiling &&
    budget.maxRetained >= retainedMinimum &&
    budget.maxRetained <= Math.min(retainedCeiling, budget.seedBudget) &&
    budget.seconds >= 1 &&
    budget.seconds <= 900 &&
    (!source ||
      (retainedOnly
        ? budget.maxRetained > retainedMinimum
        : budget.seedBudget > seedMinimum ||
          budget.maxRetained > retainedMinimum));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || (payoutOnly && !payoutOnlyApproved)) return;
    if (isCategoryAudible("generation")) unlockAudio();
    if (source) extend(source, budget, approvedRevision);
    else start(budget, approvedRevision);
  }

  return (
    <form
      id="generation-budget-form"
      className="generation-rail-form"
      data-tour={source ? undefined : "generate-budget"}
      onSubmit={submit}
    >
      {source ? (
        <div className="generation-rail-ext-head">
          <h4>Extend search budget</h4>
          <small>
            {retainedOnly
              ? "This checkpoint saturated all positive payout buckets before meeting diversity minima. Raise the retained seed limit to continue."
              : "Increase a limit to continue discovery using this checkpoint’s frozen payout plan."}
          </small>
        </div>
      ) : (
        <div
          className="generation-preset-grid"
          role="group"
          aria-label="Budget preset"
        >
          {presetOrder.map((option) => {
            const p = presets[option];
            const active = preset === option;
            const summary = `${formatCompactSeedCount(p.seedBudget)} seeds · keep ${formatCompactSeedCount(p.maxRetained)}`;
            const fullTitle = `${option}: ${p.seedBudget.toLocaleString()} seeds, keep ${p.maxRetained.toLocaleString()}`;
            return (
              <button
                key={option}
                type="button"
                className={`generation-p-card${active ? " is-on" : ""}`}
                aria-pressed={active}
                aria-label={option}
                title={fullTitle}
                onClick={() => {
                  setCustomMode(false);
                  onSelectPreset(option);
                }}
              >
                <b>{option}</b>
                <small aria-hidden="true">{summary}</small>
                <span className="studio-preview-sr-only">
                  {p.seedBudget.toLocaleString()} seeds, keep{" "}
                  {p.maxRetained.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="generation-limits-3">
        <label>
          <span aria-hidden="true">Seeds</span>
          <input
            type="number"
            aria-label="Seed limit"
            value={budget.seedBudget || ""}
            readOnly={preset !== "Custom"}
            min={seedMinimum}
            max={seedCeiling}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                seedBudget: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          <span aria-hidden="true">Retained</span>
          <input
            type="number"
            aria-label="Retained seed limit"
            value={budget.maxRetained || ""}
            readOnly={preset !== "Custom"}
            min={retainedMinimum}
            max={Math.min(
              retainedCeiling,
              budget.seedBudget || retainedCeiling,
            )}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                maxRetained: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
        <label>
          <span aria-hidden="true">Timeout</span>
          <input
            type="number"
            aria-label="Pause after (seconds)"
            value={budget.seconds || ""}
            readOnly={preset !== "Custom"}
            min={1}
            max={900}
            required
            onChange={(event) =>
              setCustom({
                ...custom,
                seconds: event.currentTarget.valueAsNumber,
              })
            }
          />
        </label>
      </div>

      {payoutOnly && (
        <label className="generation-payout-only-check">
          <input
            type="checkbox"
            checked={payoutOnlyApproved}
            onChange={({ currentTarget }) =>
              setApprovedRevision(
                currentTarget.checked ? roundTargetsRevision : undefined,
              )
            }
          />{" "}
          {source
            ? "Extend the frozen payout search only"
            : "Search payout targets only"}
        </label>
      )}

      {floorBlocked && (
        <p role="alert" className="generation-rail-alert">
          These diversity minima need at least {retainedFloor.toLocaleString()}{" "}
          retained outcomes. Raise retained outcomes or lower the minima.
        </p>
      )}

      <div className="generation-rail-submit-row">
        {!source && (
          <Button
            type="button"
            variant="secondary"
            wrap
            aria-pressed={customMode}
            onClick={() => {
              if (!customMode) {
                setCustom(budget);
                setCustomMode(true);
              } else {
                setCustomMode(false);
              }
            }}
          >
            {customMode ? "Preset" : "Custom"}
          </Button>
        )}
        {!slotStart && (
          <Button
            type="submit"
            variant="secondary"
            className="generation-rail-submit"
            data-tour={source ? undefined : "generate-start"}
            disabled={!canSubmit || busy || (payoutOnly && !payoutOnlyApproved)}
          >
            {source
              ? payoutOnly
                ? "Extend payout-only search"
                : "Extend search"
              : payoutOnly
                ? "Start payout-only search"
                : "Start search"}
            <span aria-hidden="true"> ▶</span>
          </Button>
        )}
        {clear && (
          <Button type="button" variant="secondary" wrap onClick={clear}>
            Close extension
          </Button>
        )}
      </div>
    </form>
  );
}

export function RailSavedResults({
  refinedId,
  onSelected,
}: {
  refinedId?: string | undefined;
  onSelected?: ((run: SavedGenerationRun) => void) | undefined;
}) {
  const selection = useGenerationSelection();
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function select(run: SavedGenerationRun) {
    if (!selection) return;
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    setIssue("");
    setPending(run.id);
    try {
      const report = await verifyGenerationSelection(
        run,
        selection.owner,
        next.signal,
      );
      if (next.signal.aborted) return;
      selection.select(run, report);
      onSelected?.(run);
      emitTourEvent({ type: "generate:saved-select", runId: run.id });
    } catch (error) {
      if (!next.signal.aborted)
        setIssue(
          missingGeneration(error)
            ? "This saved result has expired or is unavailable."
            : generationMessage(error),
        );
    } finally {
      if (!next.signal.aborted) setPending(null);
    }
  }

  const active = selection?.current;
  const labels = formatRunLabels(
    (selection?.saved ?? []).map((run) => ({
      id: run.id,
      createdAt: run.createdAt,
      seedBudget: run.seedBudget,
      retained: run.retained,
    })),
  );
  return (
    <section
      className="generation-rail-saved"
      data-tour="generate-saved-results"
      aria-label="Saved results"
    >
      <div className="generation-b-head">
        <h3>Saved results</h3>
      </div>
      <p className="ui-label generation-saved-note">
        Results expire 24 hours after a search ends unless you keep them. Kept
        results still count toward your storage.
      </p>
      {selection?.saved.length ? (
        <ul className="generation-saved generation-saved-chips">
          {selection.saved.map((run) => {
            const label = labels.get(run.id) ?? `Result ${run.id.slice(0, 8)}`;
            return (
              <li key={run.id}>
                <button
                  type="button"
                  className={run.id === active?.id ? "is-on" : undefined}
                  aria-pressed={run.id === active?.id}
                  disabled={pending === run.id}
                  onClick={() => void select(run)}
                >
                  {pending === run.id ? `Opening ${label}…` : label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="generation-rail-empty">
          Completed and short searches with results appear here.
        </p>
      )}
      {refinedId && active?.id === refinedId && (
        <p role="status" className="generation-rail-note">
          Saved a new result. Verify it before export.
        </p>
      )}
      {issue && (
        <p role="alert" className="generation-rail-alert">
          {issue}
        </p>
      )}
    </section>
  );
}
