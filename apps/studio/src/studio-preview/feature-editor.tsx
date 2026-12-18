import { useEffect, useMemo, useRef, useState } from "react";
import { freeSpinsFields } from "../round-contract/free-spins";
import type { FreeSpinsConfig } from "../round-contract/free-spins";
import { maxCellWeight } from "../round-contract/independent";
import { resolveLines } from "../round-contract/resolution";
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
import { enableGridEffects, GridEffectsEditor } from "./grid-effects-editor";
import { StageInspector, useStageInspector } from "./inspector-slot";
import { linesAuthoringJson, withoutFreeSpins } from "./lines-draft";
import type { LinesDraft, LinesSymbol } from "./lines-draft";
import { gameView } from "./lines-game-view";
import type { GameView } from "./lines-game-view";
import {
  featureIndependentWeights,
  revertSection,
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

function ruleDescription(
  part: Exclude<FeaturePart, "base">,
  config: FreeSpinsConfig,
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
  switch (part) {
    case "entry":
      return `After the paid spin, ${config.entryThreshold} or more ${entryPlural} award ${config.initialSpins} free ${initialSpinWord}.`;
    case "feature":
      return `Start at ${config.initialMultiplier}×. ${
        hasFeatureWeights
          ? "Use feature cell weights with the base line set and paytable."
          : "Use the base reels, line set and paytable."
      } Each free spin uses one remaining spin.`;
    case "credit":
      return config.multiplierIncrement > 0
        ? `After each free spin, increase the next multiplier by +${config.multiplierIncrement}×.`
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
  hasNonPreset,
  onSave,
}: {
  config: FreeSpinsConfig;
  symbols: readonly LinesSymbol[];
  fields: readonly NumericField[];
  includeSymbol?: boolean;
  hasNonPreset: boolean;
  onSave: (patch: Partial<FreeSpinsConfig>) => void;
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
            -readonly [K in keyof FreeSpinsConfig]?: FreeSpinsConfig[K];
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
          return (
            <label key={key}>
              {label}
              <input
                required
                name={key}
                type="number"
                step={1}
                min={min}
                max={max}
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

function ScopedState({ config }: { config: FreeSpinsConfig }) {
  return (
    <details className="studio-feature-state">
      <summary>Scoped state</summary>
      <dl>
        <dt>Round · credited total (payout units)</dt>
        <dd>Starts at 0 for each paid round.</dd>
        <dt>Feature · spins-remaining (counter)</dt>
        <dd>Starts at {config.initialSpins} on entry.</dd>
        <dt>Feature · next-multiplier (counter)</dt>
        <dd>Starts at {config.initialMultiplier} on entry.</dd>
        <dt>Spin · current-multiplier (counter)</dt>
        <dd>Copies next-multiplier on each free spin.</dd>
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
  config: FreeSpinsConfig;
  baseSymbol: LinesSymbol | undefined;
  triggerSymbol: LinesSymbol | undefined;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
}) {
  const triggerName = triggerSymbol?.name ?? config.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, config.entryThreshold);
  const initialSpinWord = config.initialSpins === 1 ? "spin" : "spins";
  const boostLabel =
    config.multiplierIncrement > 0
      ? config.initialMultiplier > 1
        ? `${config.initialMultiplier}× · +${config.multiplierIncrement}×/spin`
        : `Spin \u00a0 +${config.multiplierIncrement}× next spin`
      : config.initialMultiplier > 1
        ? `Fixed ${config.initialMultiplier}×`
        : "Multiplier off";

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
            <small>One paid spin</small>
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
            <small>
              {featureIndependentWeights(value, config.modeId)
                ? "Feature cell weights"
                : value.modeOverrides?.[config.modeId]?.reels
                  ? "Feature reel strips"
                  : "Shared reels & paytable"}
            </small>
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
  config: FreeSpinsConfig;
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
  config: FreeSpinsConfig;
  symbols: readonly LinesSymbol[];
  triggerSymbol: LinesSymbol | undefined;
  selected: FeaturePart;
  lastNonZeroIncrement: number;
  onSelectPart: (part: FeaturePart) => void;
  onPatchConfig: (label: string, patch: Partial<FreeSpinsConfig>) => void;
  onOpenGameView: (next: GameView) => void;
  edit: Edit;
}) {
  const triggerName = triggerSymbol?.name ?? config.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, 2);
  const retriggerPlural = pluralizeSymbol(
    triggerName,
    config.retriggerThreshold,
  );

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
          <CustomValuesDisclosure
            config={config}
            symbols={symbols}
            fields={["entryThreshold", "initialSpins"]}
            includeSymbol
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
          <p>Inherits from Base game</p>
          <div className="studio-feature-links">
            {(
              [
                ["Reels", "Reels"],
                ["Paytable", "Paytable"],
                ["Win rules", "Win Rules"],
              ] as const
            ).map(([label, target]) => (
              <button
                key={target}
                type="button"
                className="studio-preview-outline studio-preview-full"
                onClick={() => onOpenGameView(target)}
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
            Increase after each spin
          </label>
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
                  nextMultiplier = current + {config.multiplierIncrement}
                </code>
              </details>
              <p>
                Applied to the next free spin. Starts at{" "}
                {config.initialMultiplier}× on entry.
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
            onClick={() => onOpenGameView("Win Rules")}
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
  config: FreeSpinsConfig;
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

  function patchConfig(label: string, patch: Partial<FreeSpinsConfig>) {
    if (!config) return;
    edit(label, (current) => ({
      ...current,
      freeSpins: { ...config, ...patch },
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

  function openGameSubView(next: GameView) {
    setPlaying(false);
    gameView(draft).set(next);
  }

  if (value.gridEffects) {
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
    const topology = value.winRules?.layout !== undefined;
    return (
      <div className="studio-features-stack">
        <StageInspector title="Inspector">
          <div className="studio-feature-inspector">
            <h2>Features</h2>
            <p>
              Enable Free Spins or Grid Effects to edit triggers, flow rules,
              and interactive round replays here.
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
            {topology
              ? "Free Spins require the classic 5×3 grid. Change the layout in Win Rules first."
              : "Add Free Spins or Grid Effects to the paid round."}
          </p>
          <div className="studio-preview-actions">
            <button
              type="button"
              className="studio-preview-primary"
              disabled={!symbol || topology}
              onClick={() => {
                if (!symbol) return;
                setView("Flow");
                setSelected("entry");
                setPaidTriggers(3);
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
                    entryThreshold: 3,
                    retriggerThreshold: 3,
                    initialSpins: 2,
                    retriggerSpins: 3,
                    initialMultiplier: 1,
                    multiplierIncrement: 1,
                  },
                }));
              }}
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
