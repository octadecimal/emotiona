import { Button } from "@slotbench/ui/button";
import { fitGoals, fitPresets } from "../../fit/fit-ranking";
import type { FitPreset } from "../../fit/fit-ranking";
import { Segmented as SegmentedRadioGroup } from "@slotbench/ui/segmented";
import { count } from "./copy";
import {
  DEFAULT_CONFIRM_ROUNDS,
  DEFAULT_HIT_TOLERANCE_PPM,
  DEFAULT_RTP_TOLERANCE_PPM,
  DEFAULT_UNTIL_TARGET_MAX_SECONDS,
  fitTargets,
  geneticPresets,
  scopeCanChangeHitRate,
} from "../../fit/fit-settings";
import type { GeneticConfigInput, GeneticScope } from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { goalPalette } from "./policy";
import type { FitSession, FitSessionValue } from "./policy";
import type { ScopeActions } from "./use-scope-actions";

function budgetCard(
  key: "quick" | "standard" | "deep" | "until-target",
  name: string,
) {
  const config = geneticPresets[key];
  const stop = config.targetStop;
  const tolerance = `±${((stop?.rtpTolerancePpm ?? DEFAULT_RTP_TOLERANCE_PPM) / 10_000).toFixed(2)}pp`;
  const confirm = stop?.confirmRounds ?? DEFAULT_CONFIRM_ROUNDS;
  return {
    value: key,
    title: stop
      ? `Runs until within ${tolerance} of target, confirmed on ${count(confirm)} independent rounds`
      : `${config.populationSize} population × ${config.generations} generations, ${count(config.trainingRounds)} training rounds, ${count(config.holdoutRounds)} verification rounds`,
    label: (
      <>
        <b>{name}</b>
        <small>
          {stop
            ? `${tolerance} · ${confirm / 1000}k`
            : `${config.generations} gens · ${config.trainingRounds >= 1024 ? `${Math.round(config.trainingRounds / 1024)}k` : config.trainingRounds} rounds`}
        </small>
      </>
    ),
  };
}

const budgetOptions = [
  budgetCard("quick", "Quick"),
  budgetCard("standard", "Standard"),
  budgetCard("deep", "Deep"),
  budgetCard("until-target", "Until target"),
];

const priorityOptions: readonly { value: FitPreset; label: string }[] = [
  { value: "rtp", label: fitPresets.rtp.label },
  { value: "edits", label: "Fewer edits" },
  { value: "hit", label: "Hit rate" },
  { value: "diversity", label: "Diversity" },
];

export function RunRail({
  actions,
  currentDraft,
  isLattice,
  geneticScope,
  geneticConfig,
  priority,
  targets,
  targetRtpPct,
  weightTotal,
  protectedItems,
  activeRunning,
  applying,
  canStart,
  startRun,
  handlePresetPick,
  handleTargetStopToggle,
  handleTargetToleranceChange,
  handleKnobChange,
  handleConfirmRoundsChange,
}: {
  actions: FitSession;
  currentDraft: LinesDraft;
  isLattice: boolean;
  geneticScope: GeneticScope;
  geneticConfig: GeneticConfigInput;
  priority: FitSessionValue<"priority">;
  targets: ReturnType<typeof fitTargets>;
  targetRtpPct: number | null;
  weightTotal: number;
  protectedItems: readonly string[];
  activeRunning: boolean;
  applying: boolean;
  canStart: boolean;
  startRun: () => void;
  handlePresetPick: ScopeActions["handlePresetPick"];
  handleTargetStopToggle: ScopeActions["handleTargetStopToggle"];
  handleTargetToleranceChange: ScopeActions["handleTargetToleranceChange"];
  handleKnobChange: ScopeActions["handleKnobChange"];
  handleConfirmRoundsChange: ScopeActions["handleConfirmRoundsChange"];
}) {
  return (
    <>
      {!isLattice && (
        <div className="opt-rail-sec">
          <h3
            className="ui-eyebrow"
            title="Evolution and holdout verification budget"
          >
            Search budget
          </h3>
          <SegmentedRadioGroup
            ariaLabel="Search budget"
            className="opt-preset-grid"
            value={geneticConfig.preset}
            onChange={(next) => {
              if (next !== "custom") handlePresetPick(next);
            }}
            options={budgetOptions.map((option) => ({
              ...option,
              disabled: activeRunning || applying,
            }))}
          />
          {geneticConfig.targetStop && (
            <div
              className="opt-threshold-box"
              aria-label="Target stopping tolerances"
            >
              <div className="opt-threshold-row">
                <label className="opt-threshold-toggle">
                  <input
                    type="checkbox"
                    disabled={
                      activeRunning || applying || targetRtpPct === null
                    }
                    checked={
                      geneticConfig.targetStop.rtpTolerancePpm !== undefined
                    }
                    onChange={(e) =>
                      handleTargetStopToggle("rtp", e.currentTarget.checked)
                    }
                  />
                  <span>RTP ±</span>
                </label>
                <input
                  type="number"
                  aria-label="RTP tolerance in percentage points"
                  className="opt-threshold-input"
                  min={0.01}
                  max={5}
                  step={0.05}
                  disabled={
                    activeRunning ||
                    applying ||
                    geneticConfig.targetStop.rtpTolerancePpm === undefined
                  }
                  value={Number(
                    (
                      (geneticConfig.targetStop.rtpTolerancePpm ??
                        DEFAULT_RTP_TOLERANCE_PPM) / 10_000
                    ).toFixed(2),
                  )}
                  onChange={(e) =>
                    handleTargetToleranceChange(
                      "rtp",
                      Number(e.currentTarget.value),
                    )
                  }
                />
                <span className="opt-threshold-unit">pp</span>
              </div>
              <div className="opt-threshold-row">
                <label className="opt-threshold-toggle">
                  <input
                    type="checkbox"
                    disabled={activeRunning || applying}
                    checked={
                      geneticConfig.targetStop.hitTolerancePpm !== undefined
                    }
                    onChange={(e) =>
                      handleTargetStopToggle("hit", e.currentTarget.checked)
                    }
                  />
                  <span>Hit ±</span>
                </label>
                <input
                  type="number"
                  aria-label="Hit rate tolerance in percentage points"
                  className="opt-threshold-input"
                  min={0.05}
                  max={5}
                  step={0.05}
                  disabled={
                    activeRunning ||
                    applying ||
                    geneticConfig.targetStop.hitTolerancePpm === undefined
                  }
                  value={Number(
                    (
                      (geneticConfig.targetStop.hitTolerancePpm ??
                        DEFAULT_HIT_TOLERANCE_PPM) / 10_000
                    ).toFixed(2),
                  )}
                  onChange={(e) =>
                    handleTargetToleranceChange(
                      "hit",
                      Number(e.currentTarget.value),
                    )
                  }
                />
                <span className="opt-threshold-unit">pp</span>
              </div>
              {!scopeCanChangeHitRate(currentDraft, geneticScope) && (
                <p className="opt-threshold-note">
                  Hit rate is unchanged by an award-only scope.
                </p>
              )}
            </div>
          )}
          <details className="opt-knobs-details">
            <summary title="Custom genetic algorithm (GA) and holdout verification settings">
              Custom tuning
            </summary>
            <div className="opt-knobs-grid">
              <label className="opt-knob">
                <span>
                  {geneticConfig.targetStop ? "Max gens (cap)" : "Generations"}
                </span>
                <input
                  type="number"
                  min={geneticConfig.targetStop ? 50 : 8}
                  max={geneticConfig.targetStop ? 25000 : 64}
                  disabled={activeRunning || applying}
                  value={geneticConfig.generations}
                  onChange={(e) =>
                    handleKnobChange(
                      "generations",
                      Number(e.currentTarget.value),
                      geneticConfig.targetStop ? 50 : 8,
                      geneticConfig.targetStop ? 25000 : 64,
                    )
                  }
                />
              </label>
              {geneticConfig.targetStop && (
                <>
                  <label className="opt-knob">
                    <span>Max time (s)</span>
                    <input
                      type="number"
                      min={60}
                      max={3600}
                      step={60}
                      disabled={activeRunning || applying}
                      value={
                        geneticConfig.maxSeconds ??
                        DEFAULT_UNTIL_TARGET_MAX_SECONDS
                      }
                      onChange={(e) =>
                        handleKnobChange(
                          "maxSeconds",
                          Number(e.currentTarget.value),
                          60,
                          3600,
                        )
                      }
                    />
                  </label>
                  <label className="opt-knob">
                    <span>Confirm rounds</span>
                    <input
                      type="number"
                      min={32000}
                      max={512000}
                      step={32000}
                      disabled={activeRunning || applying}
                      value={
                        geneticConfig.targetStop.confirmRounds ??
                        DEFAULT_CONFIRM_ROUNDS
                      }
                      onChange={(e) =>
                        handleConfirmRoundsChange(Number(e.currentTarget.value))
                      }
                    />
                  </label>
                </>
              )}
              <label className="opt-knob">
                <span>Population</span>
                <input
                  type="number"
                  min={8}
                  max={48}
                  disabled={activeRunning || applying}
                  value={geneticConfig.populationSize}
                  onChange={(e) =>
                    handleKnobChange(
                      "populationSize",
                      Number(e.currentTarget.value),
                      8,
                      48,
                    )
                  }
                />
              </label>
              <label
                className="opt-knob"
                title="Elitism count — top candidates carried unchanged"
              >
                <span>Kept leaders</span>
                <input
                  type="number"
                  min={1}
                  max={4}
                  disabled={activeRunning || applying}
                  value={geneticConfig.elitismCount ?? 2}
                  onChange={(e) =>
                    handleKnobChange(
                      "elitismCount",
                      Number(e.currentTarget.value),
                      1,
                      4,
                    )
                  }
                />
              </label>
              <label
                className="opt-knob"
                title="Tournament selection pool size (k)"
              >
                <span>Selection pool</span>
                <input
                  type="number"
                  min={2}
                  max={4}
                  disabled={activeRunning || applying}
                  value={geneticConfig.tournamentSize ?? 3}
                  onChange={(e) =>
                    handleKnobChange(
                      "tournamentSize",
                      Number(e.currentTarget.value),
                      2,
                      4,
                    )
                  }
                />
              </label>
              <label className="opt-knob">
                <span>Crossover %</span>
                <input
                  type="number"
                  min={40}
                  max={95}
                  disabled={activeRunning || applying}
                  value={Math.round(
                    (geneticConfig.crossoverRatePpm ?? 750_000) / 10_000,
                  )}
                  onChange={(e) =>
                    handleKnobChange(
                      "crossoverRatePpm",
                      Number(e.currentTarget.value) * 10_000,
                      400_000,
                      950_000,
                    )
                  }
                />
              </label>
              <label className="opt-knob">
                <span>Mutation %</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  disabled={activeRunning || applying}
                  value={Math.round(
                    (geneticConfig.mutationRatePpm ?? 300_000) / 10_000,
                  )}
                  onChange={(e) =>
                    handleKnobChange(
                      "mutationRatePpm",
                      Number(e.currentTarget.value) * 10_000,
                      50_000,
                      600_000,
                    )
                  }
                />
              </label>
              <label className="opt-knob">
                <span>Training rounds</span>
                <input
                  type="number"
                  min={128}
                  max={1024}
                  step={128}
                  disabled={activeRunning || applying}
                  value={geneticConfig.trainingRounds}
                  onChange={(e) =>
                    handleKnobChange(
                      "trainingRounds",
                      Number(e.currentTarget.value),
                      128,
                      1024,
                    )
                  }
                />
              </label>
              <label
                className="opt-knob"
                title="Independent holdout rounds for finalist verification"
              >
                <span>Verification rounds</span>
                <input
                  type="number"
                  min={4096}
                  max={32768}
                  step={4096}
                  disabled={activeRunning || applying}
                  value={geneticConfig.holdoutRounds}
                  onChange={(e) =>
                    handleKnobChange(
                      "holdoutRounds",
                      Number(e.currentTarget.value),
                      4096,
                      32768,
                    )
                  }
                />
              </label>
            </div>
          </details>
        </div>
      )}

      <fieldset
        className="opt-fieldset"
        data-tour="optimize-priority"
        disabled={applying}
      >
        <legend className="studio-preview-sr-only">Priorities</legend>
        <div className="opt-rail-sec">
          <div className="opt-rail-sec-head">
            <h3 className="ui-eyebrow">Priority goal</h3>
            {!isLattice && activeRunning && (
              <span className="ui-label">frozen during run</span>
            )}
          </div>
          <SegmentedRadioGroup
            ariaLabel="Priority goal"
            className="opt-prio-seg"
            value={priority.preset}
            onChange={(next) => {
              if (next !== "custom") actions.setPreset(next);
            }}
            options={priorityOptions}
          />
          <details
            className="opt-knobs-details"
            open={priority.mode === "advanced"}
            onToggle={(e) => {
              const open = e.currentTarget.open;
              if ((open ? "advanced" : "basic") !== priority.mode) {
                actions.setMode(open ? "advanced" : "basic");
              }
            }}
          >
            <summary>
              Advanced weights ({priority.weights.rtp} / {priority.weights.hit}{" "}
              / {priority.weights.edits} / {priority.weights.diversity})
            </summary>
            <div className="opt-knobs-grid">
              {fitGoals.map((goal) => (
                <label key={goal.key} className="opt-knob">
                  <span>
                    {goal.label} ({priority.weights[goal.key]})
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    aria-label={goal.label}
                    style={{ accentColor: goalPalette[goal.key] }}
                    disabled={goal.key === "rtp" && targets.rtp === null}
                    value={priority.weights[goal.key]}
                    onChange={(e) =>
                      actions.setWeight(goal.key, Number(e.currentTarget.value))
                    }
                  />
                </label>
              ))}
            </div>
          </details>
          {weightTotal === 0 && (
            <p role="alert" className="opt-disclosure-note">
              {targets.rtp !== null
                ? "Give at least one objective a weight."
                : "Give at least one available objective a weight."}
            </p>
          )}
        </div>
      </fieldset>

      <details className="opt-knobs-details">
        <summary>
          Protected values ({protectedItems.length}{" "}
          {protectedItems.length === 1 ? "rule" : "rules"})
        </summary>
        {protectedItems.length > 0 ? (
          <ul className="opt-prot-list">
            {protectedItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p className="opt-fine" style={{ marginTop: "6px" }}>
            No locked or bounded values yet. Locks set in Symbols, Reels, or
            Paytable always apply.
          </p>
        )}
      </details>

      <Button
        type="button"
        variant="secondary"
        className="opt-run-from-tuning"
        style={{ width: "100%" }}
        disabled={!canStart}
        onClick={startRun}
      >
        {isLattice ? "Run step search" : "Run optimization"}
      </Button>
    </>
  );
}
