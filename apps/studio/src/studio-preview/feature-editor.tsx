import { useEffect, useMemo, useRef, useState } from "react";
import type { StepOn, TriggerTiming } from "../round-contract/composed";
import { freeSpinsFields } from "../round-contract/free-spins";
import { canGridRemoveTriggerSymbol } from "../round-contract/grid-effects";
import type { GridEffectsConfigV8 } from "../round-contract/grid-effects";
import { maxCellWeight } from "../round-contract/independent";
import { resolveLines } from "../round-contract/resolution";
import { activeCells } from "../round-contract/topology";
import { classicWinRules } from "../round-contract/win-rules";
import { useStudioValue } from "./draft";
import type { StudioDraft } from "./draft";
import {
  buildSampleFeatureFrames,
  FeatureSampleReplay,
  FeatureTest,
  formatSampleMultiplier,
  pluralizeSymbol,
} from "./feature-test";
import type { SampleFeatureFrame } from "./feature-test";
import {
  defaultFeatureGridEffects,
  enableGridEffects,
  GridEffectsConfigForm,
  GridEffectsEditor,
} from "./grid-effects-editor";
import { StageInspector, useStageInspector } from "./inspector-slot";
import {
  linesAuthoringJson,
  withoutFreeSpins,
  withoutGridEffects,
} from "./lines-draft";
import type {
  DraftFreeSpinsConfig,
  LinesDraft,
  LinesSymbol,
} from "./lines-draft";
import { gameView } from "./lines-game-view";
import type { GameView } from "./lines-game-view";
import {
  featureIndependentWeights,
  linesMode,
  resolveModeDraft,
  revertSection,
  setModeGridEffects,
  withFeatureIndependentWeights,
} from "./mode-overrides";
import { cellWeightRows } from "./reel-source";
import { emitTourEvent } from "../tour-v1/signals";
import { SymbolGlyph } from "./symbol-glyph";
import "./features.css";

const views = ["Flow", "Rules", "Test"] as const;
type FeatureView = (typeof views)[number];
type FeaturePart =
  "entry" | "feature" | "credit" | "retrigger" | "exit" | "base";
type NumericField = keyof typeof freeSpinsFields;
type Edit = (label: string, change: (current: LinesDraft) => unknown) => void;

const entryThresholdPresets = [3, 4, 5] as const;
const initialSpinsPresets = [2, 5, 10, 15] as const;
const retriggerThresholdPresets = [3, 4, 5] as const;
const retriggerSpinsPresets = [1, 3, 5, 10] as const;
const multiplierIncrementPresets = [1, 2, 3] as const;
const initialMultiplierPresets = [1, 2, 3, 5] as const;

const flowConnectorPath =
  "M200 78V157 M200 217V332 M88 187H38Q21 187 21 204V243 M21 274V286H200 M312 187H365Q380 187 380 204V240 M380 272V286H200";

const partLabels: Record<FeaturePart, string> = {
  entry: "Entry trigger",
  feature: "Free Spins",
  credit: "Win multiplier",
  retrigger: "Retrigger",
  exit: "Round end",
  base: "Base game",
};

const ruleSequence: readonly Exclude<FeaturePart, "base">[] = [
  "entry",
  "feature",
  "credit",
  "retrigger",
  "exit",
];

const timingOptions: readonly {
  readonly value: TriggerTiming;
  readonly label: string;
}[] = [
  { value: "initial", label: "Initial" },
  { value: "settled", label: "Settled" },
  { value: "accumulated", label: "Accumulated" },
];

const stepOnOptions: readonly {
  readonly value: StepOn;
  readonly label: string;
}[] = [
  { value: "spin", label: "Each spin" },
  { value: "cascade", label: "Each cascade" },
];

function summarizeGridEffects(config: GridEffectsConfigV8 | undefined): string {
  if (!config) return "Off";
  const repeatText =
    config.repeat === "cascade"
      ? `Cascade · up to ${config.limit}`
      : config.repeat === "respin"
        ? `Respin · up to ${config.limit}`
        : "Actions only";
  const actionCount = config.actions.length;
  const stickyCount = config.actions.filter(
    (a) => a.kind === "hold" && a.scope === "feature",
  ).length;
  const parts = [repeatText];
  if (stickyCount > 0) {
    parts.push("Sticky holds");
  } else if (actionCount > 0) {
    parts.push(`${actionCount} ${actionCount === 1 ? "action" : "actions"}`);
  }
  return parts.join(" · ");
}

function ruleDescription(
  part: Exclude<FeaturePart, "base">,
  config: DraftFreeSpinsConfig,
  symbolName: string,
  hasFeatureWeights: boolean,
): string {
  const entryPlural = pluralizeSymbol(symbolName, config.entryThreshold);
  const retriggerPlural = pluralizeSymbol(
    symbolName,
    config.retriggerThreshold,
  );
  const initialSpinWord = config.initialSpins === 1 ? "spin" : "spins";
  const extraSpinWord = config.retriggerSpins === 1 ? "spin" : "spins";
  const timing = config.timing ?? "initial";
  const stepOn = config.stepOn ?? "spin";
  switch (part) {
    case "entry": {
      const when =
        timing === "settled"
          ? "On the settled paid grid"
          : timing === "accumulated"
            ? "Accumulated across the paid spin"
            : "After the paid spin";
      return `${when}, ${config.entryThreshold} or more ${entryPlural} award ${config.initialSpins} free ${initialSpinWord}.`;
    }
    case "feature":
      return `Start at ${config.initialMultiplier}×. ${
        hasFeatureWeights
          ? "Use feature cell weights with the base line set and paytable."
          : "Use the base reels, line set and paytable."
      } Each free spin uses one remaining spin.`;
    case "credit":
      return config.multiplierIncrement > 0
        ? stepOn === "cascade"
          ? `After each cascade, increase the multiplier by +${config.multiplierIncrement}×${config.resetPerSpin ? " (resets each spin)" : ""}.`
          : `After each free spin, increase the next multiplier by +${config.multiplierIncrement}×.`
        : `All free spin awards pay at ${config.initialMultiplier}×.`;
    case "retrigger":
      return `On ${config.retriggerThreshold}+ ${retriggerPlural}, add ${config.retriggerSpins} ${extraSpinWord} to the remaining counter.`;
    case "exit":
      return "After checking for extra spins, finish when the counter reaches zero.";
  }
}

function OptionPills({
  label,
  value,
  presets,
  suffix = "",
  onSelect,
}: {
  label: string;
  value: number;
  presets: readonly number[];
  suffix?: string;
  onSelect: (next: number) => void;
}) {
  return (
    <div className="studio-feature-field">
      <span className="studio-feature-field-label">{label}</span>
      <div
        className="studio-feature-options"
        role="group"
        aria-label={`${label} presets`}
      >
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            className={value === preset ? "studio-preview-soft" : undefined}
            aria-pressed={value === preset}
            onClick={() => onSelect(preset)}
          >
            {preset}
            {suffix}
          </button>
        ))}
      </div>
    </div>
  );
}

function CustomValuesDisclosure({
  config,
  symbols,
  fields,
  includeSymbol,
  maxThreshold,
  hasNonPreset,
  onSave,
}: {
  config: DraftFreeSpinsConfig;
  symbols: readonly LinesSymbol[];
  fields: readonly NumericField[];
  includeSymbol?: boolean;
  maxThreshold?: number;
  hasNonPreset: boolean;
  onSave: (patch: Partial<DraftFreeSpinsConfig>) => void;
}) {
  const [open, setOpen] = useState(hasNonPreset);
  const effectiveOpen = open || hasNonPreset;

  return (
    <details
      className="studio-feature-custom"
      open={effectiveOpen}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Custom values</summary>
      <form
        key={JSON.stringify([
          config.symbolId,
          ...fields.map((field) => config[field]),
        ])}
        className="studio-feature-custom-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const patch: {
            -readonly [
              K in keyof DraftFreeSpinsConfig
            ]?: DraftFreeSpinsConfig[K];
          } = {};
          if (includeSymbol) {
            const symbol = form.get("symbolId");
            if (typeof symbol === "string") patch.symbolId = symbol;
          }
          for (const key of fields) {
            patch[key] = Number(form.get(key));
          }
          onSave(patch);
        }}
      >
        {includeSymbol && (
          <label>
            Trigger symbol
            <select name="symbolId" defaultValue={config.symbolId}>
              {symbols.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {fields.map((key) => {
          const { label, min, max } = freeSpinsFields[key];
          const fieldMax =
            maxThreshold !== undefined &&
            (key === "entryThreshold" || key === "retriggerThreshold")
              ? Math.min(max, maxThreshold)
              : max;
          return (
            <label key={key}>
              {label}
              <input
                required
                name={key}
                type="number"
                step={1}
                min={min}
                max={fieldMax}
                defaultValue={config[key]}
              />
            </label>
          );
        })}
        <button
          type="submit"
          className="studio-preview-outline studio-preview-full"
        >
          Apply custom values
        </button>
      </form>
    </details>
  );
}

function ScopedState({ config }: { config: DraftFreeSpinsConfig }) {
  const stepOn = config.stepOn ?? "spin";
  return (
    <details className="studio-feature-state">
      <summary>Scoped state</summary>
      <dl>
        <dt>Round · credited total (payout units)</dt>
        <dd>Starts at 0 for each paid round.</dd>
        <dt>Feature · spins-remaining (counter)</dt>
        <dd>Starts at {config.initialSpins} on entry.</dd>
        <dt>Feature · next-multiplier (counter)</dt>
        <dd>
          Starts at {config.initialMultiplier} on entry
          {stepOn === "cascade" && config.resetPerSpin
            ? " and resets to starting multiplier each free spin."
            : "."}
        </dd>
        <dt>Feature · current-multiplier (counter)</dt>
        <dd>
          {stepOn === "cascade"
            ? "Copies next-multiplier at spin start and increments on each cascade repeat."
            : "Copies next-multiplier on each free spin."}
        </dd>
      </dl>
    </details>
  );
}

function FeatureFlow({
  value,
  config,
  baseSymbol,
  triggerSymbol,
  selected,
  onSelect,
}: {
  value: LinesDraft;
  config: DraftFreeSpinsConfig;
  baseSymbol: LinesSymbol | undefined;
  triggerSymbol: LinesSymbol | undefined;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
}) {
  const triggerName = triggerSymbol?.name ?? config.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, config.entryThreshold);
  const initialSpinWord = config.initialSpins === 1 ? "spin" : "spins";
  const stepOn = config.stepOn ?? "spin";
  const boostLabel =
    config.multiplierIncrement > 0
      ? stepOn === "cascade"
        ? `${config.initialMultiplier}× · +${config.multiplierIncrement}×/cascade`
        : config.initialMultiplier > 1
          ? `${config.initialMultiplier}× · +${config.multiplierIncrement}×/spin`
          : `Spin \u00a0 +${config.multiplierIncrement}× next spin`
      : config.initialMultiplier > 1
        ? `Fixed ${config.initialMultiplier}×`
        : "Multiplier off";
  const fsResolved = resolveModeDraft(value, config.modeId);
  const baseSubtitle = value.gridEffects
    ? summarizeGridEffects(value.gridEffects)
    : "One paid spin";
  const featureSubtitle = fsResolved.draft.gridEffects
    ? summarizeGridEffects(fsResolved.draft.gridEffects)
    : featureIndependentWeights(value, config.modeId)
      ? "Feature cell weights"
      : value.modeOverrides?.[config.modeId]?.reels
        ? "Feature reel strips"
        : "Shared reels & paytable";

  return (
    <>
      <div
        className="studio-feature-flow"
        role="group"
        aria-label="Feature flow"
        data-tour="features-flow"
      >
        <svg
          viewBox="0 0 400 383"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d={flowConnectorPath}
            fill="none"
            stroke="#38536a"
            strokeWidth="2"
          />
          <path
            d={flowConnectorPath}
            fill="none"
            stroke="#7edcc8"
            className="studio-feature-tracepath"
            strokeWidth="1.6"
          />
          <path
            d="M195 147l5 6 5-6M195 322l5 6 5-6"
            stroke="#78dfc5"
            strokeWidth="2"
            fill="none"
          />
        </svg>
        <button
          type="button"
          data-node="base"
          className="studio-feature-node is-base"
          aria-pressed={selected === "base"}
          onClick={() => onSelect("base")}
        >
          {baseSymbol && (
            <span className="studio-feature-badge">
              <SymbolGlyph symbol={baseSymbol} />
            </span>
          )}
          <span>
            <b>Base game</b>
            <small>{baseSubtitle}</small>
          </span>
        </button>
        <button
          type="button"
          data-node="entry"
          className="studio-feature-token is-trigger"
          aria-pressed={selected === "entry"}
          onClick={() => onSelect("entry")}
        >
          <span className="studio-preview-sr-only">Entry trigger: </span>
          <span aria-hidden="true">★ &nbsp; </span>
          {config.entryThreshold}+ {triggerPlural} &nbsp; → &nbsp;{" "}
          {config.initialSpins} {initialSpinWord}
        </button>
        <button
          type="button"
          data-node="feature"
          className="studio-feature-node is-free"
          aria-pressed={selected === "feature"}
          onClick={() => onSelect("feature")}
        >
          {triggerSymbol && (
            <span className="studio-feature-badge">
              <SymbolGlyph symbol={triggerSymbol} />
            </span>
          )}
          <span>
            <b>Free Spins</b>
            <small>{featureSubtitle}</small>
          </span>
        </button>
        <button
          type="button"
          data-node="credit"
          className="studio-feature-token is-boost"
          aria-pressed={selected === "credit"}
          onClick={() => onSelect("credit")}
        >
          <span className="studio-preview-sr-only">Win multiplier: </span>
          {boostLabel}
        </button>
        <button
          type="button"
          data-node="retrigger"
          className="studio-feature-token is-repeat"
          aria-pressed={selected === "retrigger"}
          onClick={() => onSelect("retrigger")}
        >
          <span aria-hidden="true">↻ &nbsp; </span>Retrigger +
          {config.retriggerSpins}
        </button>
        <span className="studio-feature-exit">No spins left</span>
        <button
          type="button"
          data-node="exit"
          className="studio-feature-node is-end"
          aria-pressed={selected === "exit"}
          onClick={() => onSelect("exit")}
        >
          Round ends
        </button>
      </div>
      <p className="studio-feature-hint">
        Select a node or condition to edit it. Below {config.entryThreshold}{" "}
        {triggerPlural}, the base game ends the round.
      </p>
    </>
  );
}

function FeatureRulesList({
  value,
  config,
  symbolName,
  selected,
  onSelect,
}: {
  value: LinesDraft;
  config: DraftFreeSpinsConfig;
  symbolName: string;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
}) {
  return (
    <div className="studio-feature-rules-view">
      <p className="studio-feature-rules-intro">Free Spins · execution order</p>
      <ol className="studio-feature-rules" aria-label="Ordered feature rules">
        {ruleSequence.map((part, index) => (
          <li key={part}>
            <button
              type="button"
              className="studio-feature-rulecard"
              data-rule={part}
              aria-pressed={selected === part}
              onClick={() => onSelect(part)}
            >
              <span className="studio-feature-idx" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span>
                <b>{partLabels[part]}</b>
                <small>
                  {ruleDescription(
                    part,
                    config,
                    symbolName,
                    featureIndependentWeights(value, config.modeId) !==
                      undefined,
                  )}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function FeaturePartInspector({
  value,
  config,
  symbols,
  triggerSymbol,
  selected,
  lastNonZeroIncrement,
  onSelectPart,
  onPatchConfig,
  onOpenGameView,
  edit,
}: {
  value: LinesDraft;
  config: DraftFreeSpinsConfig;
  symbols: readonly LinesSymbol[];
  triggerSymbol: LinesSymbol | undefined;
  selected: FeaturePart;
  lastNonZeroIncrement: number;
  onSelectPart: (part: FeaturePart) => void;
  onPatchConfig: (label: string, patch: Partial<DraftFreeSpinsConfig>) => void;
  onOpenGameView: (next: GameView, modeId?: string) => void;
  edit: Edit;
}) {
  const triggerName = triggerSymbol?.name ?? config.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, 2);
  const retriggerPlural = pluralizeSymbol(
    triggerName,
    config.retriggerThreshold,
  );
  const activeCount = value.winRules?.layout
    ? activeCells(value.winRules.layout).length
    : 15;
  const timing: TriggerTiming = config.timing ?? "initial";
  const stepOn: StepOn = config.stepOn ?? "spin";
  const fsResolved = resolveModeDraft(value, config.modeId);
  const fsGridEffects = fsResolved.draft.gridEffects;
  const baseSettledConflict =
    value.gridEffects !== undefined &&
    canGridRemoveTriggerSymbol(
      value.gridEffects,
      config.symbolId,
      value.winRules?.layout,
    );
  const featureSettledConflict =
    fsGridEffects !== undefined &&
    canGridRemoveTriggerSymbol(
      fsGridEffects,
      config.symbolId,
      value.winRules?.layout,
    );
  const settledConflict = baseSettledConflict || featureSettledConflict;
  const hasFeatureCollect = Boolean(
    fsGridEffects?.actions.some((action) => action.kind === "collect"),
  );
  const overriddenSections = (
    [
      ["reels", "Reels"],
      ["paytable", "Paytable"],
      ["lines", "Paylines"],
      ["winRules", "Win Rules"],
      ["gridEffects", "Grid Effects"],
    ] as const
  )
    .filter(([key]) => fsResolved.overridden[key])
    .map(([, label]) => label);

  return (
    <div className="studio-feature-inspector" data-tour="features-inspector">
      <h2>{partLabels[selected]}</h2>
      {selected === "entry" && (
        <>
          <p>After evaluating the paid grid</p>
          <div className="studio-feature-inline">
            {triggerSymbol && <SymbolGlyph symbol={triggerSymbol} />}
            <b>{triggerName}</b>
            <small>Anywhere</small>
          </div>
          <OptionPills
            label={`Minimum ${triggerPlural}`}
            value={config.entryThreshold}
            presets={entryThresholdPresets}
            onSelect={(entryThreshold) =>
              onPatchConfig("Edit entry threshold", { entryThreshold })
            }
          />
          <OptionPills
            label="Free spins awarded"
            value={config.initialSpins}
            presets={initialSpinsPresets}
            onSelect={(initialSpins) =>
              onPatchConfig("Edit starting spins", { initialSpins })
            }
          />
          <div className="studio-feature-field">
            <span className="studio-feature-field-label">Trigger timing</span>
            <div
              className="studio-feature-options"
              role="group"
              aria-label="Trigger timing presets"
            >
              {timingOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={
                    timing === option.value ? "studio-preview-soft" : undefined
                  }
                  aria-pressed={timing === option.value}
                  disabled={
                    option.value === "settled" &&
                    settledConflict &&
                    timing !== "settled"
                  }
                  onClick={() =>
                    onPatchConfig("Edit trigger timing", {
                      timing: option.value,
                    })
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
            {settledConflict && (
              <p className="studio-feature-warning" role="status">
                Settled timing conflicts with a{" "}
                {baseSettledConflict && featureSettledConflict
                  ? "Base and Free Spins"
                  : baseSettledConflict
                    ? "Base"
                    : "Free Spins"}{" "}
                collect or remove action on {triggerName}. Use Initial or
                Accumulated timing.
              </p>
            )}
          </div>
          <CustomValuesDisclosure
            config={config}
            symbols={symbols}
            fields={["entryThreshold", "initialSpins"]}
            includeSymbol
            maxThreshold={activeCount}
            hasNonPreset={
              !(entryThresholdPresets as readonly number[]).includes(
                config.entryThreshold,
              ) ||
              !(initialSpinsPresets as readonly number[]).includes(
                config.initialSpins,
              )
            }
            onSave={(patch) => onPatchConfig("Edit Free Spins entry", patch)}
          />
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>Destination</span>
              <b>Free Spins</b>
            </div>
            <p>
              Scatter awards still pay. Retriggers use the same trigger symbol.
            </p>
          </div>
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => onSelectPart("retrigger")}
          >
            Edit retrigger →
          </button>
        </>
      )}

      {selected === "feature" && (
        <>
          <p>
            {overriddenSections.length > 0
              ? `Overridden: ${overriddenSections.join(", ")}`
              : "Inherits from Base game"}
          </p>
          <div className="studio-feature-links">
            {(
              [
                ["Edit Reels", "Reels"],
                ["Edit Paytable", "Paytable"],
                ["Edit Win Rules", "Win Rules"],
              ] as const
            ).map(([label, target]) => (
              <button
                key={target}
                type="button"
                className="studio-preview-outline studio-preview-full"
                onClick={() => onOpenGameView(target, config.modeId)}
              >
                {label} ↗
              </button>
            ))}
          </div>
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>Starting spins</span>
              <b>{config.initialSpins}</b>
            </div>
            <div className="studio-feature-row">
              <span>Multiplier</span>
              <b>{config.initialMultiplier}×</b>
            </div>
            <div className="studio-feature-row">
              <span>Grid Effects</span>
              <b>{summarizeGridEffects(fsGridEffects)}</b>
            </div>
          </div>
          <div className="studio-preview-line">
            <FeatureDistribution value={value} edit={edit} />
          </div>
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={() => onSelectPart("credit")}
          >
            Edit multiplier
          </button>
        </>
      )}

      {selected === "retrigger" && (
        <>
          <p>
            When {config.retriggerThreshold}+ {retriggerPlural} land during free
            spins
          </p>
          <OptionPills
            label="Retrigger threshold"
            value={config.retriggerThreshold}
            presets={retriggerThresholdPresets}
            onSelect={(retriggerThreshold) =>
              onPatchConfig("Edit retrigger threshold", { retriggerThreshold })
            }
          />
          <OptionPills
            label="Extra spins"
            value={config.retriggerSpins}
            presets={retriggerSpinsPresets}
            onSelect={(retriggerSpins) =>
              onPatchConfig("Edit extra spins", { retriggerSpins })
            }
          />
          <CustomValuesDisclosure
            config={config}
            symbols={symbols}
            fields={["retriggerThreshold", "retriggerSpins"]}
            maxThreshold={activeCount}
            hasNonPreset={
              !(retriggerThresholdPresets as readonly number[]).includes(
                config.retriggerThreshold,
              ) ||
              !(retriggerSpinsPresets as readonly number[]).includes(
                config.retriggerSpins,
              )
            }
            onSave={(patch) =>
              onPatchConfig("Edit Free Spins retrigger", patch)
            }
          />
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>Trigger</span>
              <b>
                {config.retriggerThreshold}+ {retriggerPlural}
              </b>
            </div>
            <div className="studio-feature-row">
              <span>Added spins</span>
              <b>+{config.retriggerSpins}</b>
            </div>
            <p>Check for extra spins before testing for round end.</p>
          </div>
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => onSelectPart("entry")}
          >
            Edit threshold
          </button>
        </>
      )}

      {selected === "credit" && (
        <>
          <div className="studio-feature-field">
            <span className="studio-feature-field-label">
              Step multiplier on
            </span>
            <div
              className="studio-feature-options"
              role="group"
              aria-label="Step multiplier on"
            >
              {stepOnOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={
                    stepOn === option.value ? "studio-preview-soft" : undefined
                  }
                  aria-pressed={stepOn === option.value}
                  onClick={() =>
                    onPatchConfig("Edit multiplier trigger", {
                      stepOn: option.value,
                      ...(option.value === "spin" && { resetPerSpin: false }),
                    })
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <label className="studio-feature-switchline">
            <input
              type="checkbox"
              checked={config.multiplierIncrement > 0}
              onChange={(event) =>
                onPatchConfig("Toggle multiplier progression", {
                  multiplierIncrement: event.currentTarget.checked
                    ? Math.max(1, lastNonZeroIncrement)
                    : 0,
                })
              }
            />
            {stepOn === "cascade"
              ? "Increase after each cascade"
              : "Increase after each spin"}
          </label>
          {stepOn === "cascade" && (
            <label className="studio-feature-switchline">
              <input
                type="checkbox"
                checked={Boolean(config.resetPerSpin)}
                onChange={(event) =>
                  onPatchConfig("Toggle multiplier reset per spin", {
                    resetPerSpin: event.currentTarget.checked,
                  })
                }
              />
              Reset multiplier each free spin
            </label>
          )}
          <label className="studio-feature-switchline">
            <input
              type="checkbox"
              checked={Boolean(config.multiplyCoins)}
              onChange={(event) =>
                onPatchConfig("Toggle coin collection multiplier", {
                  multiplyCoins: event.currentTarget.checked,
                })
              }
            />
            Multiply collected coins
          </label>
          {!hasFeatureCollect && config.multiplyCoins && (
            <p className="studio-feature-notice">
              Applies whenever a Collect action credits coins inside Free Spins.
            </p>
          )}
          {config.multiplierIncrement > 0 ? (
            <>
              <OptionPills
                label="Increase by"
                value={config.multiplierIncrement}
                presets={multiplierIncrementPresets}
                suffix="×"
                onSelect={(multiplierIncrement) =>
                  onPatchConfig("Edit multiplier increment", {
                    multiplierIncrement,
                  })
                }
              />
              <OptionPills
                label="Starting multiplier"
                value={config.initialMultiplier}
                presets={initialMultiplierPresets}
                suffix="×"
                onSelect={(initialMultiplier) =>
                  onPatchConfig("Edit starting multiplier", {
                    initialMultiplier,
                  })
                }
              />
              <details open>
                <summary>Expression</summary>
                <code>
                  {stepOn === "cascade"
                    ? `currentMultiplier += ${config.multiplierIncrement} (on cascade)${config.resetPerSpin ? " · resets each spin" : ""}`
                    : `nextMultiplier = current + ${config.multiplierIncrement}`}
                </code>
              </details>
              <p>
                {stepOn === "cascade"
                  ? `Starts at ${config.initialMultiplier}×${config.resetPerSpin ? " each free spin" : " on entry"} and escalates on each cascade.`
                  : `Applied to the next free spin. Starts at ${config.initialMultiplier}× on entry.`}
              </p>
            </>
          ) : (
            <>
              <OptionPills
                label="Starting multiplier"
                value={config.initialMultiplier}
                presets={initialMultiplierPresets}
                suffix="×"
                onSelect={(initialMultiplier) =>
                  onPatchConfig("Edit starting multiplier", {
                    initialMultiplier,
                  })
                }
              />
              <p>Multiplier stays at {config.initialMultiplier}×.</p>
            </>
          )}
          <CustomValuesDisclosure
            config={config}
            symbols={symbols}
            fields={["multiplierIncrement", "initialMultiplier"]}
            hasNonPreset={
              (config.multiplierIncrement > 0 &&
                !(multiplierIncrementPresets as readonly number[]).includes(
                  config.multiplierIncrement,
                )) ||
              !(initialMultiplierPresets as readonly number[]).includes(
                config.initialMultiplier,
              )
            }
            onSave={(patch) =>
              onPatchConfig("Edit Free Spins multiplier", patch)
            }
          />
        </>
      )}

      {selected === "exit" && (
        <>
          <p>Check once all actions on the grid have resolved.</p>
          <code>spinsRemaining == 0</code>
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>Starting spins</span>
              <b>{config.initialSpins}</b>
            </div>
            <div className="studio-feature-row">
              <span>Retrigger adds</span>
              <b>+{config.retriggerSpins}</b>
            </div>
            <p>Sum the paid spin and every free spin award.</p>
          </div>
        </>
      )}

      {selected === "base" && (
        <>
          <p>
            One paid spin starts the round. Evaluate all active win rules before
            checking the feature trigger.
          </p>
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => onOpenGameView("Win Rules", linesMode.id)}
          >
            View Win Rules
          </button>
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={() => onSelectPart("entry")}
          >
            Edit trigger
          </button>
        </>
      )}
    </div>
  );
}

function FeatureTestInspector({
  value,
  config,
  triggerSymbol,
  paidTriggers,
  frame,
  onSelectPaidTriggers,
  onRestart,
  onEditTrigger,
}: {
  value: LinesDraft;
  config: DraftFreeSpinsConfig;
  triggerSymbol: LinesSymbol | undefined;
  paidTriggers: number;
  frame: SampleFeatureFrame | undefined;
  onSelectPaidTriggers: (count: number) => void;
  onRestart: () => void;
  onEditTrigger: () => void;
}) {
  const triggerName = triggerSymbol?.name ?? config.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, 2);
  const triggerEntryPlural = pluralizeSymbol(
    triggerName,
    config.entryThreshold,
  );
  const triggerCounts = useMemo(() => {
    const base = [2, 3, 4, 5];
    if (
      config.entryThreshold > 5 &&
      config.entryThreshold <= 15 &&
      !base.includes(config.entryThreshold)
    ) {
      return [...base, config.entryThreshold];
    }
    return base;
  }, [config.entryThreshold]);

  return (
    <div className="studio-feature-inspector" data-tour="features-inspector">
      <h2>Test scenario</h2>
      <OptionPills
        label={`${triggerPlural} on paid spin`}
        value={paidTriggers}
        presets={triggerCounts}
        onSelect={onSelectPaidTriggers}
      />
      <div className="studio-preview-line">
        <div className="studio-feature-row">
          <span>Trigger</span>
          <b>
            {config.entryThreshold}+ {triggerEntryPlural}
          </b>
        </div>
        <div className="studio-feature-row">
          <span>Retriggers</span>
          <b>{frame?.retriggers ?? 0}</b>
        </div>
      </div>
      <div className="studio-preview-line">
        <h3>Before multiplier</h3>
        <p>
          {value.winRules?.between === "highest"
            ? "Highest award only"
            : value.winRules?.between === "priority"
              ? "Priority order"
              : "All awards added"}
        </p>
        {frame?.breakdown.map((entry) => (
          <div className="studio-feature-row" key={entry.label}>
            <span>{entry.label}</span>
            <b>{formatSampleMultiplier(entry.amount)}</b>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="studio-preview-outline studio-preview-full"
        onClick={onRestart}
      >
        Restart round
      </button>
      <button
        type="button"
        className="studio-preview-soft studio-preview-full"
        onClick={onEditTrigger}
      >
        Edit trigger
      </button>
    </div>
  );
}

function PerModeGridEffectsCard({
  value,
  config,
  symbols,
  edit,
}: {
  value: LinesDraft;
  config: DraftFreeSpinsConfig;
  symbols: readonly LinesSymbol[];
  edit: Edit;
}) {
  const [targetMode, setTargetMode] = useState<"base" | "free-spins">("base");
  const modeId = config.modeId;
  const fsOverride = value.modeOverrides?.[modeId]?.gridEffects;
  const fsState: "inherit" | "disabled" | "override" =
    fsOverride === undefined
      ? "inherit"
      : fsOverride === null
        ? "disabled"
        : "override";

  return (
    <section
      className="studio-preview-card studio-features studio-grid-mode-card"
      aria-label="Per-mode Grid Effects"
    >
      <div className="studio-feature-head">
        <h3>Grid Effects</h3>
        <div
          className="studio-feature-switch"
          role="group"
          aria-label="Grid Effects mode"
        >
          <button
            type="button"
            className={
              targetMode === "base" ? "studio-preview-soft" : undefined
            }
            aria-pressed={targetMode === "base"}
            onClick={() => setTargetMode("base")}
          >
            Base game
          </button>
          <button
            type="button"
            className={
              targetMode === "free-spins" ? "studio-preview-soft" : undefined
            }
            aria-pressed={targetMode === "free-spins"}
            onClick={() => setTargetMode("free-spins")}
          >
            Free Spins
          </button>
        </div>
      </div>

      {targetMode === "base" ? (
        value.gridEffects ? (
          <div className="studio-grid-mode-body">
            <GridEffectsConfigForm
              config={value.gridEffects}
              symbols={symbols}
              allowFeatureScope={false}
              onSave={(label, next) =>
                edit(label, (current) =>
                  setModeGridEffects(current, linesMode.id, next),
                )
              }
            />
            <div className="studio-preview-actions studio-preview-line">
              <button
                type="button"
                className="studio-preview-outline"
                onClick={() =>
                  edit("Disable Base Grid Effects", withoutGridEffects)
                }
              >
                Disable Base Grid Effects
              </button>
            </div>
          </div>
        ) : (
          <div className="studio-grid-mode-empty">
            <p className="studio-feature-notice">
              Off on Base game. Add cascades, respins, mystery reveals, or coin
              collection alongside Free Spins.
            </p>
            <div className="studio-preview-actions">
              <button
                type="button"
                className="studio-preview-soft"
                disabled={symbols.length === 0}
                onClick={() =>
                  edit("Enable Base Grid Effects", enableGridEffects)
                }
              >
                Enable Grid Effects
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="studio-grid-mode-body">
          <div
            className="studio-feature-options studio-grid-mode-policy"
            role="group"
            aria-label="Free Spins Grid Effects policy"
          >
            <button
              type="button"
              className={
                fsState === "inherit" ? "studio-preview-soft" : undefined
              }
              aria-pressed={fsState === "inherit"}
              onClick={() =>
                edit("Inherit Free Spins Grid Effects", (current) =>
                  setModeGridEffects(current, modeId, undefined),
                )
              }
            >
              Inherit from Base
            </button>
            <button
              type="button"
              className={
                fsState === "disabled" ? "studio-preview-soft" : undefined
              }
              aria-pressed={fsState === "disabled"}
              onClick={() =>
                edit("Disable Free Spins Grid Effects", (current) =>
                  setModeGridEffects(current, modeId, null),
                )
              }
            >
              Disable in Free Spins
            </button>
            <button
              type="button"
              className={
                fsState === "override" ? "studio-preview-soft" : undefined
              }
              aria-pressed={fsState === "override"}
              onClick={() => {
                if (fsState === "override") return;
                edit("Override Free Spins Grid Effects", (current) =>
                  setModeGridEffects(
                    current,
                    modeId,
                    current.gridEffects
                      ? structuredClone(current.gridEffects)
                      : defaultFeatureGridEffects(current),
                  ),
                );
              }}
            >
              Override in Free Spins
            </button>
          </div>
          {fsState === "inherit" && (
            <p className="studio-feature-notice">
              Inherits Base game Grid Effects:{" "}
              <strong>{summarizeGridEffects(value.gridEffects)}</strong>.
            </p>
          )}
          {fsState === "disabled" && (
            <p className="studio-feature-notice">
              Grid Effects are explicitly disabled during Free Spins, even if
              active in Base game.
            </p>
          )}
          {fsState === "override" && fsOverride && (
            <GridEffectsConfigForm
              config={fsOverride}
              symbols={symbols}
              allowFeatureScope
              onSave={(label, next) =>
                edit(`Free Spins: ${label}`, (current) =>
                  setModeGridEffects(current, modeId, next),
                )
              }
            />
          )}
        </div>
      )}
    </section>
  );
}

export function FeatureEditor({ draft }: { draft: StudioDraft<LinesDraft> }) {
  const { id, value } = useStudioValue(draft.revision);
  const { openInspector } = useStageInspector();
  const [view, setView] = useState<FeatureView>("Flow");
  const [selected, setSelected] = useState<FeaturePart>("entry");
  const [paidTriggers, setPaidTriggers] = useState(3);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const lastNonZeroIncrementRef = useRef(1);

  const config = value.freeSpins;
  if (config && config.multiplierIncrement > 0) {
    lastNonZeroIncrementRef.current = config.multiplierIncrement;
  }

  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const triggerSymbol = config
    ? (symbols.find(({ id }) => id === config.symbolId) ??
      value.symbols.find(({ id }) => id === config.symbolId) ??
      symbols[0])
    : undefined;
  const baseSymbol =
    symbols.find(({ id }) => id === "diamond" && id !== triggerSymbol?.id) ??
    symbols.find(({ id }) => id !== triggerSymbol?.id) ??
    triggerSymbol;

  const sampleFrames = useMemo(
    () => (config ? buildSampleFeatureFrames(value, config, paidTriggers) : []),
    [value, config, paidTriggers],
  );
  const lastSampleStep = Math.max(0, sampleFrames.length - 1);
  const clampedStep = Math.min(step, lastSampleStep);
  const activeFrame = sampleFrames[clampedStep];

  useEffect(() => {
    if (view !== "Test" || !playing || lastSampleStep === 0) return;
    const timer = window.setInterval(() => {
      setStep((current) => {
        const next = current + 1;
        if (next >= lastSampleStep) {
          setPlaying(false);
          return lastSampleStep;
        }
        return next;
      });
    }, 1300);
    return () => window.clearInterval(timer);
  }, [view, playing, lastSampleStep]);

  function edit(label: string, change: (current: LinesDraft) => unknown) {
    setError("");
    setPlaying(false);
    setStep(0);
    try {
      draft.edit(label, change);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not update feature rules.",
      );
    }
  }

  function patchConfig(label: string, patch: Partial<DraftFreeSpinsConfig>) {
    if (!config) return;
    edit(label, (current) => ({
      ...current,
      freeSpins: { ...config, ...patch },
    }));
  }

  function enableFreeSpins() {
    const symbol = symbols.find(({ id }) => id === "star") ?? symbols[0];
    if (!symbol) return;
    const maxCells = value.winRules?.layout
      ? activeCells(value.winRules.layout).length
      : 15;
    const threshold = Math.min(3, Math.max(1, maxCells));
    setView("Flow");
    setSelected("entry");
    setPaidTriggers(threshold);
    setStep(0);
    edit("Enable Free Spins", (current) => ({
      ...current,
      ...(!current.winRules && {
        winRules: classicWinRules,
        autoFreeSpinsWinRules: true,
      }),
      freeSpins: {
        modeId: "free-spins",
        symbolId: symbol.id,
        entryThreshold: threshold,
        retriggerThreshold: threshold,
        initialSpins: 2,
        retriggerSpins: 3,
        initialMultiplier: 1,
        multiplierIncrement: 1,
      },
    }));
  }

  function selectPart(part: FeaturePart) {
    setError("");
    setSelected(part);
    openInspector();
  }

  function switchView(next: FeatureView) {
    setError("");
    setPlaying(false);
    if (next === "Test") {
      setStep(0);
      emitTourEvent({ type: "features:test-open" });
    }
    setView(next);
  }

  function openGameSubView(next: GameView, modeId?: string) {
    setPlaying(false);
    if (modeId) {
      draft.setMode(modeId);
    }
    gameView(draft).set(next);
  }

  if (!config && value.gridEffects) {
    return (
      <div className="studio-features-stack">
        <section
          className="studio-preview-card studio-features"
          data-tour="features-workspace"
        >
          <GridEffectsEditor
            value={value}
            config={value.gridEffects}
            edit={edit}
            revisionId={id}
            onEnableFreeSpins={enableFreeSpins}
          />
          {error && <p role="alert">{error}</p>}
        </section>
        <div className="studio-feature-meta">
          <MathIdentity key={id} value={value} />
        </div>
      </div>
    );
  }

  if (!config) {
    const symbol = symbols.find(({ id }) => id === "star") ?? symbols[0];
    return (
      <div className="studio-features-stack">
        <StageInspector title="Inspector">
          <div className="studio-feature-inspector">
            <h2>Features</h2>
            <p>
              Enable Free Spins, Grid Effects, or both together to compose
              triggers, cascades, sticky holds, and interactive round replays
              here.
            </p>
          </div>
        </StageInspector>
        <section
          className="studio-preview-card studio-features"
          data-tour="features-workspace"
        >
          <div className="studio-feature-head">
            <h2>Features</h2>
          </div>
          <p className="studio-preview-muted">
            Add Free Spins, Grid Effects, or compose them together with any Win
            Rules layout.
          </p>
          <div className="studio-preview-actions">
            <button
              type="button"
              className="studio-preview-primary"
              disabled={!symbol}
              onClick={enableFreeSpins}
            >
              Enable Free Spins
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              disabled={!symbol}
              onClick={() => edit("Enable Grid Effects", enableGridEffects)}
            >
              Enable Grid Effects
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </section>
        <div className="studio-feature-meta">
          <MathIdentity key={id} value={value} />
        </div>
      </div>
    );
  }

  return (
    <div className="studio-features-stack">
      <StageInspector title="Inspector">
        {view === "Test" ? (
          <FeatureTestInspector
            value={value}
            config={config}
            triggerSymbol={triggerSymbol}
            paidTriggers={paidTriggers}
            frame={activeFrame}
            onSelectPaidTriggers={(count) => {
              setPlaying(false);
              setPaidTriggers(count);
              setStep(0);
            }}
            onRestart={() => {
              setPlaying(false);
              setStep(0);
            }}
            onEditTrigger={() => {
              setSelected("entry");
              switchView("Flow");
            }}
          />
        ) : (
          <FeaturePartInspector
            value={value}
            config={config}
            symbols={symbols}
            triggerSymbol={triggerSymbol}
            selected={selected}
            lastNonZeroIncrement={lastNonZeroIncrementRef.current}
            onSelectPart={(part) => {
              setError("");
              setSelected(part);
            }}
            onPatchConfig={patchConfig}
            onOpenGameView={openGameSubView}
            edit={edit}
          />
        )}
      </StageInspector>

      <section
        className="studio-preview-card studio-features"
        data-tour="features-workspace"
      >
        <div className="studio-feature-head">
          <h2>Free Spins</h2>
          <div
            className="studio-feature-switch"
            role="group"
            aria-label="Feature views"
          >
            {views.map((name) => (
              <button
                type="button"
                key={name}
                data-tour={
                  name === "Flow"
                    ? "features-flow-tab"
                    : name === "Rules"
                      ? "features-rules-tab"
                      : name === "Test"
                        ? "features-test-tab"
                        : undefined
                }
                className={view === name ? "studio-preview-soft" : undefined}
                aria-pressed={view === name}
                onClick={() => switchView(name)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        {view === "Flow" ? (
          <FeatureFlow
            value={value}
            config={config}
            baseSymbol={baseSymbol}
            triggerSymbol={triggerSymbol}
            selected={selected}
            onSelect={selectPart}
          />
        ) : view === "Rules" ? (
          <FeatureRulesList
            value={value}
            config={config}
            symbolName={triggerSymbol?.name ?? config.symbolId}
            selected={selected}
            onSelect={selectPart}
          />
        ) : (
          <div data-tour="features-test-panel">
            {triggerSymbol && (
              <FeatureSampleReplay
                config={config}
                triggerSymbol={triggerSymbol}
                frames={sampleFrames}
                step={clampedStep}
                playing={playing}
                onStep={(next) => {
                  setPlaying(false);
                  setStep(Math.max(0, Math.min(next, lastSampleStep)));
                  emitTourEvent({ type: "features:test-step" });
                }}
                onTogglePlay={() => {
                  if (playing) {
                    setPlaying(false);
                    return;
                  }
                  if (clampedStep >= lastSampleStep) setStep(0);
                  setPlaying(true);
                  emitTourEvent({ type: "features:test-step" });
                }}
              />
            )}
            <FeatureTest key={`test-${id}`} value={value} />
          </div>
        )}

        {view !== "Test" && (
          <button
            type="button"
            className="studio-preview-primary studio-preview-full studio-feature-test-cta"
            onClick={() => switchView("Test")}
          >
            Test round →
          </button>
        )}

        {error && <p role="alert">{error}</p>}
      </section>

      {view !== "Test" && (
        <PerModeGridEffectsCard
          value={value}
          config={config}
          symbols={symbols}
          edit={edit}
        />
      )}

      <div className="studio-feature-meta">
        <div className="studio-feature-meta-row">
          <MathIdentity key={`math-${id}`} value={value} />
          <button
            type="button"
            className="studio-preview-outline studio-feature-disable"
            onClick={() => edit("Disable Free Spins", withoutFreeSpins)}
          >
            Disable Free Spins
          </button>
        </div>
        {view !== "Test" && <ScopedState config={config} />}
      </div>
    </div>
  );
}

function MathIdentity({ value }: { value: LinesDraft }) {
  const [hash, setHash] = useState("");
  useEffect(() => {
    let current = true;
    void resolveLines(linesAuthoringJson(value)).then(
      ({ mathHash }) => {
        if (current) setHash(mathHash);
      },
      () => {
        if (current) setHash("Unavailable");
      },
    );
    return () => {
      current = false;
    };
  }, [value]);
  return (
    <p className="studio-feature-identity">
      Math hash <output aria-label="Math hash">{hash || "Resolving…"}</output>
    </p>
  );
}

function FeatureDistribution({
  value,
  edit,
}: {
  value: LinesDraft;
  edit: (label: string, change: (current: LinesDraft) => unknown) => void;
}) {
  const modeId = value.freeSpins?.modeId ?? "free-spins";
  const reelsOverride = value.modeOverrides?.[modeId]?.reels;
  const weights = featureIndependentWeights(value, modeId);
  const weighted =
    weights !== undefined ||
    (reelsOverride === undefined && value.source === "independent");
  const rows = weights ?? cellWeightRows(value);
  const strips = reelsOverride?.strips ?? value.strips;
  return (
    <div className="studio-feature-distribution">
      <p>
        {weights
          ? "Feature override · Independent cell weights"
          : reelsOverride
            ? "Feature override · Cyclic reel strips"
            : weighted
              ? "Inherited · Independent cell weights"
              : "Inherited · Cyclic reel strips"}
      </p>
      {weighted ? (
        <form
          key={JSON.stringify(rows)}
          className="studio-feature-weights-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            edit("Edit Free Spins weights", (current) =>
              withFeatureIndependentWeights(
                current,
                rows.map(([id]) => [id, Number(form.get(id))] as const),
                modeId,
              ),
            );
          }}
        >
          <div className="studio-feature-weights">
            {rows.map(([id, weight]) => (
              <label key={id}>
                {value.symbols.find((symbol) => symbol.id === id)?.name}
                <input
                  type="number"
                  name={id}
                  min={0}
                  max={maxCellWeight}
                  step={1}
                  defaultValue={weight}
                  required
                  readOnly={!weights}
                />
              </label>
            ))}
          </div>
          {weights && (
            <button
              type="submit"
              className="studio-preview-primary studio-preview-full"
            >
              Apply weights
            </button>
          )}
        </form>
      ) : (
        <p>Stops per reel {strips.map((strip) => strip.length).join(" · ")}</p>
      )}
      {reelsOverride ? (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={() =>
            edit("Restore Free Spins inheritance", (current) =>
              revertSection(current, modeId, "reels"),
            )
          }
        >
          Restore inheritance
        </button>
      ) : (
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          onClick={() =>
            edit("Override Free Spins source", (current) =>
              withFeatureIndependentWeights(
                current,
                cellWeightRows(current),
                modeId,
              ),
            )
          }
        >
          Override with cell weights
        </button>
      )}
    </div>
  );
}
