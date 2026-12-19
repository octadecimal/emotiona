import { useEffect, useMemo, useRef, useState } from "react";
import type { StepOn, TriggerTiming } from "../round-contract/composed";
import { freeSpinsFields } from "../round-contract/free-spins";
import { canGridRemoveTriggerSymbol } from "../round-contract/grid-effects";
import type { GridEffectsConfigV8 } from "../round-contract/grid-effects";
import { maxCellWeight } from "../round-contract/independent";
import { resolveLines } from "../round-contract/resolution";
import { awardUnits } from "../round-contract/resolution-exact";
import { classicWinRules } from "../round-contract/win-rules";
import { formatAmount } from "../round-player/frame";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import {
  buildSampleFeatureFrames,
  FeatureSampleReplay,
  FeatureTest,
  formatSampleMultiplier,
  pluralizeSymbol,
} from "./feature-test";
import type { SampleFeatureFrame } from "./feature-test";
import {
  draftActiveCellCount,
  draftDimensions,
} from "../model/grid-dimensions";
import {
  defaultFeatureGridEffects,
  enableGridEffects,
  GridEffectsConfigForm,
  GridEffectsEditor,
} from "./grid-effects-editor";
import { StageInspector, useStageInspector } from "../stage-kit/inspector-slot";
import {
  defaultHoldSpinGridEffects,
  holdSpinModeId,
  linesAuthoringJson,
  withoutFreeSpins,
  withoutGridEffects,
  withoutHoldSpin,
} from "../model/lines-draft";
import type {
  DraftFreeSpinsConfig,
  DraftHoldSpinConfig,
  LinesDraft,
  LinesSymbol,
} from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import type { GameView } from "../model/lines-game-view";
import {
  featureIndependentWeights,
  linesMode,
  resolveModeDraft,
  revertSection,
  setModeGridEffects,
  withFeatureIndependentWeights,
} from "../model/mode-overrides";
import { cellWeightRows } from "../model/reel-source";
import { emitTourEvent } from "../stage-kit/signals";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import {
  anteBetCostPresets,
  boostAnteTriggerReels,
  buyBonusCostPresets,
  cleanupOrphanedWagerModes,
  defaultAnteBetMode,
  defaultBuyBonusMode,
  formatWagerMultiple,
  maxPossibleRtpRatio,
  parseWagerMultipleToMicros,
  WAGER_MODES_UI_ENABLED,
} from "../model/wager-modes";
import type {
  DraftAnteBetMode,
  DraftBuyBonusMode,
  DraftWagerMode,
} from "../model/wager-modes";
import "./features.css";

const views = ["Flow", "Rules", "Test"] as const;
type FeatureView = (typeof views)[number];
type FeaturePart =
  | "entry"
  | "feature"
  | "credit"
  | "retrigger"
  | "exit"
  | "base"
  | "hs-entry"
  | "hs-feature"
  | "hs-credit"
  | "hs-exit";
type NumericField = keyof typeof freeSpinsFields;
type Edit = (label: string, change: (current: LinesDraft) => unknown) => void;

const entryThresholdPresets = [3, 4, 5] as const;
const initialSpinsPresets = [2, 5, 10, 15] as const;
const retriggerThresholdPresets = [3, 4, 5] as const;
const retriggerSpinsPresets = [1, 3, 5, 10] as const;
const multiplierIncrementPresets = [1, 2, 3] as const;
const initialMultiplierPresets = [1, 2, 3, 5] as const;
const holdSpinThresholdPresets = [3, 4, 5, 6] as const;
const holdSpinSpinsPresets = [2, 3, 5] as const;
const fullGridBonusPresets: readonly (string | undefined)[] = [
  undefined,
  "25000000",
  "50000000",
  "100000000",
  "250000000",
];

const flowConnectorPath =
  "M200 78V157 M200 217V332 M88 187H38Q21 187 21 204V243 M21 274V286H200 M312 187H365Q380 187 380 204V240 M380 272V286H200";

const partLabels: Record<FeaturePart, string> = {
  entry: "Entry trigger",
  feature: "Free Spins",
  credit: "Win multiplier",
  retrigger: "Retrigger",
  exit: "Round end",
  base: "Base game",
  "hs-entry": "Hold & Spin entry",
  "hs-feature": "Hold & Spin",
  "hs-credit": "Bonus & multiplier",
  "hs-exit": "Hold & Spin settlement",
};

const ruleSequence: readonly (
  "entry" | "feature" | "credit" | "retrigger" | "exit"
)[] = ["entry", "feature", "credit", "retrigger", "exit"];

const holdSpinRuleSequence: readonly (
  "hs-entry" | "hs-feature" | "hs-credit" | "hs-exit"
)[] = ["hs-entry", "hs-feature", "hs-credit", "hs-exit"];

function orderedSiblingKinds(
  freeSpins: DraftFreeSpinsConfig,
  holdSpin: DraftHoldSpinConfig,
): readonly ("free-spins" | "hold-spin")[] {
  const fsPriority = freeSpins.priority ?? 0;
  const hsPriority = holdSpin.priority;
  if (hsPriority > fsPriority) return ["hold-spin", "free-spins"];
  if (fsPriority > hsPriority) return ["free-spins", "hold-spin"];
  return freeSpins.modeId < holdSpin.modeId
    ? ["free-spins", "hold-spin"]
    : ["hold-spin", "free-spins"];
}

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
  const lockCount = config.actions.filter((a) => a.kind === "lock").length;
  const stickyCount = config.actions.filter(
    (a) => a.kind === "hold" && a.scope === "feature",
  ).length;
  const parts = [repeatText];
  if (lockCount > 0) {
    parts.push("Lock coins");
  } else if (stickyCount > 0) {
    parts.push("Sticky holds");
  } else if (actionCount > 0) {
    parts.push(`${actionCount} ${actionCount === 1 ? "action" : "actions"}`);
  }
  return parts.join(" · ");
}

function holdSpinRuleDescription(
  part: "hs-entry" | "hs-feature" | "hs-credit" | "hs-exit",
  config: DraftHoldSpinConfig,
  symbolName: string,
): string {
  const plural = pluralizeSymbol(symbolName, config.entryThreshold);
  const spinWord = config.initialSpins === 1 ? "respin" : "respins";
  const timing = config.timing ?? "initial";
  const stepOn = config.stepOn ?? "spin";
  switch (part) {
    case "hs-entry": {
      const when =
        timing === "settled"
          ? "On the settled paid grid"
          : timing === "accumulated"
            ? "Accumulated across the paid spin"
            : "After the paid spin";
      return `${when}, ${config.entryThreshold} or more ${plural} enter Hold & Spin with ${config.initialSpins} resetting ${spinWord}.`;
    }
    case "hs-feature":
      return `${
        config.carryTriggerHolds
          ? `Carry triggering ${plural} onto the board as locked coins.`
          : "Start on a fresh Hold & Spin board."
      } Every newly locked ${symbolName} resets spins remaining to ${config.initialSpins}.`;
    case "hs-credit": {
      const bonusPart = config.fullGridBonus
        ? `Full-grid bonus +${formatAmount(BigInt(config.fullGridBonus))}.`
        : "No full-grid bonus.";
      const multPart =
        config.multiplierIncrement > 0
          ? `Multiplier starts at ${config.initialMultiplier}× (+${config.multiplierIncrement}×/${stepOn})${config.multiplyCoins ? ", applied to locked coins" : ""}.`
          : config.initialMultiplier > 1
            ? `Fixed ${config.initialMultiplier}× multiplier${config.multiplyCoins ? " on wins and coins" : ""}.`
            : "1× multiplier.";
      return `${bonusPart} ${multPart}`;
    }
    case "hs-exit":
      return "Finish when respins reach 0 or every active cell is locked, then credit final spin wins, optional full-grid bonus, and all locked coins in column-row order.";
  }
}

function ruleDescription(
  part: "entry" | "feature" | "credit" | "retrigger" | "exit",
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
  if (presets.length === 0) return null;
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
              ? Math.min(64, maxThreshold)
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

function ScopedState({
  config,
  holdSpin,
}: {
  config?: DraftFreeSpinsConfig;
  holdSpin?: DraftHoldSpinConfig;
}) {
  const stepOn = config?.stepOn ?? "spin";
  return (
    <details className="studio-feature-state">
      <summary>Scoped state</summary>
      <dl>
        <dt>Round · credited total (payout units)</dt>
        <dd>Starts at 0 for each paid round.</dd>
        {config && (
          <>
            <dt>Free Spins · spins-remaining (additive counter)</dt>
            <dd>
              Starts at {config.initialSpins} on entry and adds +
              {config.retriggerSpins} on retrigger.
            </dd>
            <dt>Free Spins · next-multiplier / current-multiplier</dt>
            <dd>
              Starts at {config.initialMultiplier}× on entry
              {stepOn === "cascade" && config.resetPerSpin
                ? " and resets to starting multiplier each free spin."
                : "."}
            </dd>
          </>
        )}
        {holdSpin && (
          <>
            <dt>Hold &amp; Spin · spins-remaining (reset counter)</dt>
            <dd>
              Starts at {holdSpin.initialSpins} on entry and resets to{" "}
              {holdSpin.initialSpins} whenever a new coin locks.
            </dd>
            <dt>Hold &amp; Spin · lockedValues (deferred coins)</dt>
            <dd>
              Persists across respins
              {holdSpin.carryTriggerHolds
                ? " (including carried trigger coins)"
                : ""}{" "}
              and credits on feature exit
              {holdSpin.fullGridBonus
                ? ` after the ${formatAmount(BigInt(holdSpin.fullGridBonus))} full-grid bonus.`
                : "."}
            </dd>
          </>
        )}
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

function HoldSpinFlow({
  value,
  holdSpin,
  baseSymbol,
  triggerSymbol,
  selected,
  onSelect,
}: {
  value: LinesDraft;
  holdSpin: DraftHoldSpinConfig;
  baseSymbol: LinesSymbol | undefined;
  triggerSymbol: LinesSymbol | undefined;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
}) {
  const triggerName = triggerSymbol?.name ?? holdSpin.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, holdSpin.entryThreshold);
  const spinWord = holdSpin.initialSpins === 1 ? "respin" : "respins";
  const hsResolved = resolveModeDraft(value, holdSpin.modeId);
  const baseSubtitle = value.gridEffects
    ? summarizeGridEffects(value.gridEffects)
    : "One paid spin";
  const featureSubtitle = holdSpin.carryTriggerHolds
    ? `Carry holds · ${summarizeGridEffects(hsResolved.draft.gridEffects)}`
    : summarizeGridEffects(hsResolved.draft.gridEffects);
  const bonusLabel = holdSpin.fullGridBonus
    ? `Full grid +${formatAmount(BigInt(holdSpin.fullGridBonus))}`
    : holdSpin.multiplierIncrement > 0
      ? `${holdSpin.initialMultiplier}× · +${holdSpin.multiplierIncrement}×/${holdSpin.stepOn ?? "spin"}`
      : holdSpin.initialMultiplier > 1
        ? `Fixed ${holdSpin.initialMultiplier}×`
        : "Bonus & mult";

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
            stroke="#f2c078"
            className="studio-feature-tracepath"
            strokeWidth="1.6"
          />
          <path
            d="M195 147l5 6 5-6M195 322l5 6 5-6"
            stroke="#f2c078"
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
          data-node="hs-entry"
          className="studio-feature-token is-trigger"
          aria-pressed={selected === "hs-entry"}
          onClick={() => onSelect("hs-entry")}
        >
          <span className="studio-preview-sr-only">
            Hold &amp; Spin entry:{" "}
          </span>
          <span aria-hidden="true">🔒 &nbsp; </span>
          {holdSpin.entryThreshold}+ {triggerPlural} &nbsp; → &nbsp;{" "}
          {holdSpin.initialSpins} {spinWord}
        </button>
        <button
          type="button"
          data-node="hs-feature"
          className="studio-feature-node is-hold-spin"
          aria-pressed={selected === "hs-feature"}
          onClick={() => onSelect("hs-feature")}
        >
          {triggerSymbol && (
            <span className="studio-feature-badge">
              <SymbolGlyph symbol={triggerSymbol} />
            </span>
          )}
          <span>
            <b>Hold &amp; Spin</b>
            <small>{featureSubtitle}</small>
          </span>
        </button>
        <button
          type="button"
          data-node="hs-credit"
          className="studio-feature-token is-boost"
          aria-pressed={selected === "hs-credit"}
          onClick={() => onSelect("hs-credit")}
        >
          <span className="studio-preview-sr-only">
            Bonus &amp; multiplier:{" "}
          </span>
          {bonusLabel}
        </button>
        <button
          type="button"
          data-node="hs-reset"
          className="studio-feature-token is-repeat"
          aria-pressed={selected === "hs-feature"}
          onClick={() => onSelect("hs-feature")}
        >
          <span aria-hidden="true">↻ &nbsp; </span>Lock resets to{" "}
          {holdSpin.initialSpins}
        </button>
        <span className="studio-feature-exit">0 respins or grid full</span>
        <button
          type="button"
          data-node="hs-exit"
          className="studio-feature-node is-end"
          aria-pressed={selected === "hs-exit"}
          onClick={() => onSelect("hs-exit")}
        >
          Settle locked coins
        </button>
      </div>
      <p className="studio-feature-hint">
        Select a node to configure Hold &amp; Spin. Locked coins persist across
        respins and settle on exit.
      </p>
    </>
  );
}

function SiblingFeaturesFlow({
  value,
  freeSpins,
  holdSpin,
  baseSymbol,
  fsTriggerSymbol,
  hsTriggerSymbol,
  selected,
  onSelect,
}: {
  value: LinesDraft;
  freeSpins: DraftFreeSpinsConfig;
  holdSpin: DraftHoldSpinConfig;
  baseSymbol: LinesSymbol | undefined;
  fsTriggerSymbol: LinesSymbol | undefined;
  hsTriggerSymbol: LinesSymbol | undefined;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
}) {
  const order = orderedSiblingKinds(freeSpins, holdSpin);
  const firstLabel = order[0] === "free-spins" ? "Free Spins" : "Hold & Spin";
  const secondLabel = order[1] === "free-spins" ? "Free Spins" : "Hold & Spin";
  const baseSubtitle = value.gridEffects
    ? summarizeGridEffects(value.gridEffects)
    : "One paid spin";
  const fsTriggerName = fsTriggerSymbol?.name ?? freeSpins.symbolId;
  const hsTriggerName = hsTriggerSymbol?.name ?? holdSpin.symbolId;
  const fsResolved = resolveModeDraft(value, freeSpins.modeId);
  const hsResolved = resolveModeDraft(value, holdSpin.modeId);

  return (
    <>
      <div
        className="studio-sibling-flow"
        role="group"
        aria-label="Feature flow"
        data-tour="features-flow"
      >
        <div className="studio-sibling-anchor">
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
        </div>

        <div className="studio-sibling-branches">
          {order.map((kind, idx) => {
            const rank = idx + 1;
            if (kind === "free-spins") {
              const priority = freeSpins.priority ?? 0;
              const triggerPlural = pluralizeSymbol(
                fsTriggerName,
                freeSpins.entryThreshold,
              );
              const spinWord = freeSpins.initialSpins === 1 ? "spin" : "spins";
              const boost =
                freeSpins.multiplierIncrement > 0
                  ? `${freeSpins.initialMultiplier}× · +${freeSpins.multiplierIncrement}×/${freeSpins.stepOn ?? "spin"}`
                  : freeSpins.initialMultiplier > 1
                    ? `Fixed ${freeSpins.initialMultiplier}×`
                    : "Multiplier 1×";
              return (
                <div
                  key="free-spins"
                  className="studio-sibling-branch is-free"
                  data-sibling="free-spins"
                  data-rank={rank}
                >
                  <div className="studio-sibling-branch-head">
                    <span className="studio-sibling-rank">#{rank}</span>
                    <span>Priority {priority}</span>
                  </div>
                  <button
                    type="button"
                    data-node="entry"
                    className="studio-feature-token"
                    aria-pressed={selected === "entry"}
                    onClick={() => onSelect("entry")}
                  >
                    ★ {freeSpins.entryThreshold}+ {triggerPlural} →{" "}
                    {freeSpins.initialSpins} {spinWord}
                  </button>
                  <button
                    type="button"
                    data-node="feature"
                    className="studio-feature-node is-free"
                    aria-pressed={selected === "feature"}
                    onClick={() => onSelect("feature")}
                  >
                    {fsTriggerSymbol && (
                      <span className="studio-feature-badge">
                        <SymbolGlyph symbol={fsTriggerSymbol} />
                      </span>
                    )}
                    <span>
                      <b>Free Spins</b>
                      <small>
                        {fsResolved.draft.gridEffects
                          ? summarizeGridEffects(fsResolved.draft.gridEffects)
                          : "Additive spins"}
                      </small>
                    </span>
                  </button>
                  <div className="studio-sibling-tokens">
                    <button
                      type="button"
                      data-node="credit"
                      className="studio-feature-token is-boost"
                      aria-pressed={selected === "credit"}
                      onClick={() => onSelect("credit")}
                    >
                      {boost}
                    </button>
                    <button
                      type="button"
                      data-node="retrigger"
                      className="studio-feature-token is-repeat"
                      aria-pressed={selected === "retrigger"}
                      onClick={() => onSelect("retrigger")}
                    >
                      ↻ Retrigger +{freeSpins.retriggerSpins}
                    </button>
                  </div>
                </div>
              );
            }

            const triggerPlural = pluralizeSymbol(
              hsTriggerName,
              holdSpin.entryThreshold,
            );
            const spinWord = holdSpin.initialSpins === 1 ? "respin" : "respins";
            const bonusText = holdSpin.fullGridBonus
              ? `Full grid +${formatAmount(BigInt(holdSpin.fullGridBonus))}`
              : holdSpin.multiplierIncrement > 0
                ? `${holdSpin.initialMultiplier}× · +${holdSpin.multiplierIncrement}×/${holdSpin.stepOn ?? "spin"}`
                : holdSpin.initialMultiplier > 1
                  ? `Fixed ${holdSpin.initialMultiplier}×`
                  : "Bonus & mult";
            return (
              <div
                key="hold-spin"
                className="studio-sibling-branch is-hold-spin"
                data-sibling="hold-spin"
                data-rank={rank}
              >
                <div className="studio-sibling-branch-head">
                  <span className="studio-sibling-rank">#{rank}</span>
                  <span>Priority {holdSpin.priority}</span>
                </div>
                <button
                  type="button"
                  data-node="hs-entry"
                  className="studio-feature-token"
                  aria-pressed={selected === "hs-entry"}
                  onClick={() => onSelect("hs-entry")}
                >
                  🔒 {holdSpin.entryThreshold}+ {triggerPlural} →{" "}
                  {holdSpin.initialSpins} {spinWord}
                </button>
                <button
                  type="button"
                  data-node="hs-feature"
                  className="studio-feature-node is-hold-spin"
                  aria-pressed={selected === "hs-feature"}
                  onClick={() => onSelect("hs-feature")}
                >
                  {hsTriggerSymbol && (
                    <span className="studio-feature-badge">
                      <SymbolGlyph symbol={hsTriggerSymbol} />
                    </span>
                  )}
                  <span>
                    <b>Hold &amp; Spin</b>
                    <small>
                      {holdSpin.carryTriggerHolds
                        ? `Carry · ${summarizeGridEffects(hsResolved.draft.gridEffects)}`
                        : summarizeGridEffects(hsResolved.draft.gridEffects)}
                    </small>
                  </span>
                </button>
                <div className="studio-sibling-tokens">
                  <button
                    type="button"
                    data-node="hs-credit"
                    className="studio-feature-token is-boost"
                    aria-pressed={selected === "hs-credit"}
                    onClick={() => onSelect("hs-credit")}
                  >
                    {bonusText}
                  </button>
                  <button
                    type="button"
                    data-node="hs-exit"
                    className="studio-feature-token is-repeat"
                    aria-pressed={selected === "hs-exit"}
                    onClick={() => onSelect("hs-exit")}
                  >
                    ↻ Lock resets to {holdSpin.initialSpins} · Settle
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="studio-sibling-anchor">
          <button
            type="button"
            data-node="exit"
            className="studio-feature-node is-end"
            aria-pressed={selected === "exit" || selected === "hs-exit"}
            onClick={() => onSelect("exit")}
          >
            Round ends
          </button>
        </div>
      </div>
      <p className="studio-feature-hint">
        Simultaneous sibling triggers run in priority order: #{1} {firstLabel}{" "}
        runs first from the frozen base grid, followed by #{2} {secondLabel}.
      </p>
    </>
  );
}

function HoldSpinRulesList({
  holdSpin,
  symbolName,
  selected,
  onSelect,
  heading = "Hold & Spin · execution order",
}: {
  holdSpin: DraftHoldSpinConfig;
  symbolName: string;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
  heading?: string;
}) {
  return (
    <div className="studio-feature-rules-view studio-feature-rules-group">
      <p className="studio-feature-rules-intro">{heading}</p>
      <ol
        className="studio-feature-rules"
        aria-label="Ordered Hold & Spin rules"
      >
        {holdSpinRuleSequence.map((part, index) => (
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
                  {holdSpinRuleDescription(part, holdSpin, symbolName)}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function FeatureRulesList({
  value,
  config,
  symbolName,
  selected,
  onSelect,
  heading = "Free Spins · execution order",
}: {
  value: LinesDraft;
  config: DraftFreeSpinsConfig;
  symbolName: string;
  selected: FeaturePart;
  onSelect: (part: FeaturePart) => void;
  heading?: string;
}) {
  return (
    <div className="studio-feature-rules-view studio-feature-rules-group">
      <p className="studio-feature-rules-intro">{heading}</p>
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
  const activeCount = draftActiveCellCount(value);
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
            presets={entryThresholdPresets.filter((n) => n <= activeCount)}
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
          {value.holdSpin && (
            <div className="studio-feature-field">
              <label>
                Trigger priority (higher runs first)
                <input
                  type="number"
                  min={0}
                  max={65_535}
                  step={1}
                  value={config.priority ?? 0}
                  onChange={(event) => {
                    const next = Number(event.currentTarget.value);
                    if (Number.isInteger(next) && next >= 0 && next <= 65_535) {
                      onPatchConfig("Edit Free Spins priority", {
                        priority: next,
                      });
                    }
                  }}
                />
              </label>
            </div>
          )}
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
            presets={retriggerThresholdPresets.filter((n) => n <= activeCount)}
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
  const maxTriggers = draftActiveCellCount(value);
  const triggerCounts = useMemo(() => {
    const base = [2, 3, 4, 5].filter((n) => n <= maxTriggers);
    if (
      config.entryThreshold >= 1 &&
      config.entryThreshold <= maxTriggers &&
      !base.includes(config.entryThreshold)
    ) {
      return [...base, config.entryThreshold].sort((a, b) => a - b);
    }
    return base.length > 0 ? base : [Math.max(1, maxTriggers)];
  }, [config.entryThreshold, maxTriggers]);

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

function HoldSpinPartInspector({
  value,
  holdSpin,
  symbols,
  triggerSymbol,
  selected,
  lastNonZeroIncrement,
  onSelectPart,
  onPatchHoldSpin,
  onOpenGameView,
  edit,
}: {
  value: LinesDraft;
  holdSpin: DraftHoldSpinConfig;
  symbols: readonly LinesSymbol[];
  triggerSymbol: LinesSymbol | undefined;
  selected: "hs-entry" | "hs-feature" | "hs-credit" | "hs-exit" | "base";
  lastNonZeroIncrement: number;
  onSelectPart: (part: FeaturePart) => void;
  onPatchHoldSpin: (label: string, patch: Partial<DraftHoldSpinConfig>) => void;
  onOpenGameView: (next: GameView, modeId?: string) => void;
  edit: Edit;
}) {
  const triggerName = triggerSymbol?.name ?? holdSpin.symbolId;
  const triggerPlural = pluralizeSymbol(triggerName, 2);
  const activeCount = draftActiveCellCount(value);
  const timing: TriggerTiming = holdSpin.timing ?? "initial";
  const stepOn: StepOn = holdSpin.stepOn ?? "spin";
  const hsResolved = resolveModeDraft(value, holdSpin.modeId);
  const hsGridEffects = hsResolved.draft.gridEffects;
  const baseSettledConflict =
    value.gridEffects !== undefined &&
    canGridRemoveTriggerSymbol(
      value.gridEffects,
      holdSpin.symbolId,
      value.winRules?.layout,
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
    .filter(([key]) => hsResolved.overridden[key])
    .map(([, label]) => label);
  const customBonusWager = holdSpin.fullGridBonus
    ? formatAmount(BigInt(holdSpin.fullGridBonus)).replace(/×$/u, "")
    : "";

  return (
    <div className="studio-feature-inspector" data-tour="features-inspector">
      <h2>{partLabels[selected]}</h2>

      {selected === "hs-entry" && (
        <>
          <p>After evaluating the paid grid</p>
          <div className="studio-feature-field">
            <label>
              Trigger &amp; lock symbol
              <select
                value={holdSpin.symbolId}
                onChange={(event) => {
                  const nextSymbolId = event.currentTarget.value;
                  if (nextSymbolId === holdSpin.symbolId) return;
                  edit("Edit Hold & Spin trigger symbol", (current) => {
                    if (!current.holdSpin) return current;
                    const oldId = current.holdSpin.symbolId;
                    const hsGe =
                      current.modeOverrides?.[current.holdSpin.modeId]
                        ?.gridEffects;
                    const updatedGe = hsGe
                      ? {
                          ...hsGe,
                          actions: hsGe.actions.map((action) =>
                            action.kind === "lock" &&
                            action.select.kind === "symbol" &&
                            action.select.id === oldId
                              ? {
                                  ...action,
                                  select: {
                                    kind: "symbol" as const,
                                    id: nextSymbolId,
                                  },
                                }
                              : action,
                          ),
                        }
                      : defaultHoldSpinGridEffects(nextSymbolId);
                    const withGe = setModeGridEffects(
                      current,
                      current.holdSpin.modeId,
                      updatedGe,
                    );
                    return {
                      ...withGe,
                      holdSpin: {
                        ...current.holdSpin,
                        symbolId: nextSymbolId,
                      },
                    };
                  });
                }}
              >
                {symbols.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <OptionPills
            label={`Minimum ${triggerPlural}`}
            value={holdSpin.entryThreshold}
            presets={holdSpinThresholdPresets.filter((n) => n <= activeCount)}
            onSelect={(entryThreshold) =>
              onPatchHoldSpin("Edit Hold & Spin entry threshold", {
                entryThreshold,
              })
            }
          />
          <OptionPills
            label="Starting respins"
            value={holdSpin.initialSpins}
            presets={holdSpinSpinsPresets}
            onSelect={(initialSpins) =>
              onPatchHoldSpin("Edit Hold & Spin starting respins", {
                initialSpins,
              })
            }
          />
          <div className="studio-feature-field">
            <span className="studio-feature-field-label">Trigger timing</span>
            <div
              className="studio-feature-options"
              role="group"
              aria-label="Hold & Spin trigger timing presets"
            >
              {timingOptions.map((option) => {
                const blockedByCarry =
                  option.value === "accumulated" && holdSpin.carryTriggerHolds;
                const blockedBySettled =
                  option.value === "settled" &&
                  baseSettledConflict &&
                  timing !== "settled";
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={
                      timing === option.value
                        ? "studio-preview-soft"
                        : undefined
                    }
                    aria-pressed={timing === option.value}
                    disabled={blockedByCarry || blockedBySettled}
                    onClick={() =>
                      onPatchHoldSpin("Edit Hold & Spin trigger timing", {
                        timing: option.value,
                      })
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {holdSpin.carryTriggerHolds && (
              <p className="studio-feature-notice">
                Accumulated timing requires disabling Carry trigger holds.
              </p>
            )}
            {baseSettledConflict && (
              <p className="studio-feature-warning" role="status">
                Settled timing conflicts with a Base collect or remove action on{" "}
                {triggerName}. Use Initial timing.
              </p>
            )}
          </div>
          <div className="studio-feature-field">
            <label>
              Trigger priority (higher runs first)
              <input
                type="number"
                min={0}
                max={65_535}
                step={1}
                value={holdSpin.priority}
                onChange={(event) => {
                  const next = Number(event.currentTarget.value);
                  if (Number.isInteger(next) && next >= 0 && next <= 65_535) {
                    onPatchHoldSpin("Edit Hold & Spin priority", {
                      priority: next,
                    });
                  }
                }}
              />
            </label>
          </div>
          <details className="studio-feature-custom">
            <summary>Custom values</summary>
            <form
              key={JSON.stringify([
                holdSpin.entryThreshold,
                holdSpin.initialSpins,
              ])}
              className="studio-feature-custom-form"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                onPatchHoldSpin("Edit Hold & Spin entry", {
                  entryThreshold: Number(form.get("entryThreshold")),
                  initialSpins: Number(form.get("initialSpins")),
                });
              }}
            >
              <label>
                Entry threshold
                <input
                  required
                  name="entryThreshold"
                  type="number"
                  step={1}
                  min={1}
                  max={activeCount}
                  defaultValue={holdSpin.entryThreshold}
                />
              </label>
              <label>
                Starting respins
                <input
                  required
                  name="initialSpins"
                  type="number"
                  step={1}
                  min={1}
                  max={100}
                  defaultValue={holdSpin.initialSpins}
                />
              </label>
              <button
                type="submit"
                className="studio-preview-outline studio-preview-full"
              >
                Apply custom values
              </button>
            </form>
          </details>
          <button
            type="button"
            className="studio-preview-outline studio-preview-full"
            onClick={() => onSelectPart("hs-feature")}
          >
            Edit Hold &amp; Spin mode →
          </button>
        </>
      )}

      {selected === "hs-feature" && (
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
                onClick={() => onOpenGameView(target, holdSpin.modeId)}
              >
                {label} ↗
              </button>
            ))}
          </div>
          <label className="studio-feature-switchline">
            <input
              type="checkbox"
              checked={holdSpin.carryTriggerHolds}
              disabled={timing === "accumulated" && !holdSpin.carryTriggerHolds}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                onPatchHoldSpin("Toggle carry trigger holds", {
                  carryTriggerHolds: checked,
                  ...(checked && timing === "accumulated"
                    ? { timing: "initial" }
                    : {}),
                });
              }}
            />
            Carry trigger coins on entry
          </label>
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>Reset counter</span>
              <b>{holdSpin.initialSpins} respins</b>
            </div>
            <div className="studio-feature-row">
              <span>Grid Effects</span>
              <b>{summarizeGridEffects(hsGridEffects)}</b>
            </div>
          </div>
          <div className="studio-preview-line">
            <FeatureDistribution
              value={value}
              modeId={holdSpin.modeId}
              modeName="Hold & Spin"
              edit={edit}
            />
          </div>
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            onClick={() => onSelectPart("hs-credit")}
          >
            Edit bonus &amp; multiplier
          </button>
        </>
      )}

      {selected === "hs-credit" && (
        <>
          <div className="studio-feature-field">
            <span className="studio-feature-field-label">Full-grid bonus</span>
            <div
              className="studio-feature-options"
              role="group"
              aria-label="Full-grid bonus presets"
            >
              {fullGridBonusPresets.map((preset) => {
                const active = holdSpin.fullGridBonus === preset;
                return (
                  <button
                    key={preset ?? "off"}
                    type="button"
                    className={active ? "studio-preview-soft" : undefined}
                    aria-pressed={active}
                    onClick={() => {
                      edit("Edit full-grid bonus", (current) => {
                        if (!current.holdSpin) return current;
                        const next = { ...current.holdSpin };
                        if (preset === undefined) {
                          delete (next as { fullGridBonus?: string })
                            .fullGridBonus;
                        } else {
                          next.fullGridBonus = preset;
                        }
                        return { ...current, holdSpin: next };
                      });
                    }}
                  >
                    {preset === undefined
                      ? "Off"
                      : formatAmount(BigInt(preset))}
                  </button>
                );
              })}
            </div>
            <form
              key={customBonusWager}
              className="studio-feature-custom-form"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const field = form.get("bonusWager");
                const raw = typeof field === "string" ? field.trim() : "";
                edit("Edit full-grid bonus", (current) => {
                  if (!current.holdSpin) return current;
                  const next = { ...current.holdSpin };
                  if (!raw || raw === "0") {
                    delete (next as { fullGridBonus?: string }).fullGridBonus;
                  } else {
                    next.fullGridBonus = awardUnits([raw], "exact");
                  }
                  return { ...current, holdSpin: next };
                });
              }}
            >
              <label>
                Custom full-grid bonus (× wager, blank for off)
                <input
                  name="bonusWager"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 100"
                  defaultValue={customBonusWager}
                />
              </label>
              <button
                type="submit"
                className="studio-preview-outline studio-preview-full"
              >
                Apply full-grid bonus
              </button>
            </form>
          </div>

          <div className="studio-feature-field">
            <span className="studio-feature-field-label">
              Step multiplier on
            </span>
            <div
              className="studio-feature-options"
              role="group"
              aria-label="Hold & Spin step multiplier on"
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
                    onPatchHoldSpin("Edit Hold & Spin multiplier trigger", {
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
              checked={holdSpin.multiplierIncrement > 0}
              onChange={(event) =>
                onPatchHoldSpin("Toggle Hold & Spin multiplier progression", {
                  multiplierIncrement: event.currentTarget.checked
                    ? Math.max(1, lastNonZeroIncrement)
                    : 0,
                })
              }
            />
            {stepOn === "cascade"
              ? "Increase after each cascade"
              : "Increase after each respin"}
          </label>
          {stepOn === "cascade" && (
            <label className="studio-feature-switchline">
              <input
                type="checkbox"
                checked={Boolean(holdSpin.resetPerSpin)}
                onChange={(event) =>
                  onPatchHoldSpin("Toggle Hold & Spin multiplier reset", {
                    resetPerSpin: event.currentTarget.checked,
                  })
                }
              />
              Reset multiplier each respin
            </label>
          )}
          <label className="studio-feature-switchline">
            <input
              type="checkbox"
              checked={Boolean(holdSpin.multiplyCoins)}
              onChange={(event) =>
                onPatchHoldSpin("Toggle Hold & Spin coin multiplier", {
                  multiplyCoins: event.currentTarget.checked,
                })
              }
            />
            Multiply locked coins &amp; full-grid bonus
          </label>
          <OptionPills
            label="Starting multiplier"
            value={holdSpin.initialMultiplier}
            presets={initialMultiplierPresets}
            suffix="×"
            onSelect={(initialMultiplier) =>
              onPatchHoldSpin("Edit Hold & Spin starting multiplier", {
                initialMultiplier,
              })
            }
          />
          {holdSpin.multiplierIncrement > 0 && (
            <OptionPills
              label="Increase by"
              value={holdSpin.multiplierIncrement}
              presets={multiplierIncrementPresets}
              suffix="×"
              onSelect={(multiplierIncrement) =>
                onPatchHoldSpin("Edit Hold & Spin multiplier increment", {
                  multiplierIncrement,
                })
              }
            />
          )}
        </>
      )}

      {selected === "hs-exit" && (
        <>
          <p>
            Ends when respins reach 0 or every active cell holds a locked coin.
          </p>
          <code>spinsRemaining == 0 || allActiveCellsLocked</code>
          <div className="studio-preview-line">
            <div className="studio-feature-row">
              <span>1. Final spin wins</span>
              <b>× current-multiplier</b>
            </div>
            <div className="studio-feature-row">
              <span>2. Full-grid bonus</span>
              <b>
                {holdSpin.fullGridBonus
                  ? formatAmount(BigInt(holdSpin.fullGridBonus))
                  : "Off"}
              </b>
            </div>
            <div className="studio-feature-row">
              <span>3. Deferred coins</span>
              <b>(col, row) order{holdSpin.multiplyCoins ? " × mult" : ""}</b>
            </div>
            <p>
              Locked coin values stay deferred until exit settlement and clear
              on ExitFeature.
            </p>
          </div>
        </>
      )}

      {selected === "base" && (
        <>
          <p>
            One paid spin starts the round. Evaluate all active win rules before
            checking feature triggers.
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
            onClick={() => onSelectPart("hs-entry")}
          >
            Edit Hold &amp; Spin entry
          </button>
        </>
      )}
    </div>
  );
}

function PerModeGridEffectsCard({
  value,
  freeSpins,
  holdSpin,
  symbols,
  edit,
}: {
  value: LinesDraft;
  freeSpins: DraftFreeSpinsConfig | undefined;
  holdSpin: DraftHoldSpinConfig | undefined;
  symbols: readonly LinesSymbol[];
  edit: Edit;
}) {
  const [requestedMode, setRequestedMode] = useState<
    "base" | "free-spins" | "hold-spin"
  >(holdSpin && !freeSpins ? "hold-spin" : "base");
  const targetMode: "base" | "free-spins" | "hold-spin" =
    requestedMode === "free-spins" && !freeSpins
      ? "base"
      : requestedMode === "hold-spin" && !holdSpin
        ? "base"
        : requestedMode;
  const fsModeId = freeSpins?.modeId ?? "free-spins";
  const fsOverride = freeSpins
    ? value.modeOverrides?.[fsModeId]?.gridEffects
    : undefined;
  const fsState: "inherit" | "disabled" | "override" =
    fsOverride === undefined
      ? "inherit"
      : fsOverride === null
        ? "disabled"
        : "override";
  const hsModeId = holdSpin?.modeId ?? holdSpinModeId;
  const hsOverride = holdSpin
    ? value.modeOverrides?.[hsModeId]?.gridEffects
    : undefined;

  const dimensions = draftDimensions(value);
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
            onClick={() => setRequestedMode("base")}
          >
            Base game
          </button>
          {freeSpins && (
            <button
              type="button"
              className={
                targetMode === "free-spins" ? "studio-preview-soft" : undefined
              }
              aria-pressed={targetMode === "free-spins"}
              onClick={() => setRequestedMode("free-spins")}
            >
              Free Spins
            </button>
          )}
          {holdSpin && (
            <button
              type="button"
              className={
                targetMode === "hold-spin" ? "studio-preview-soft" : undefined
              }
              aria-pressed={targetMode === "hold-spin"}
              onClick={() => setRequestedMode("hold-spin")}
            >
              Hold &amp; Spin
            </button>
          )}
        </div>
      </div>

      {targetMode === "base" ? (
        value.gridEffects ? (
          <div className="studio-grid-mode-body">
            <GridEffectsConfigForm
              config={value.gridEffects}
              symbols={symbols}
              dimensions={dimensions}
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
              collection alongside your features.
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
      ) : targetMode === "free-spins" && freeSpins ? (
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
                  setModeGridEffects(current, fsModeId, undefined),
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
                  setModeGridEffects(current, fsModeId, null),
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
                    fsModeId,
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
              dimensions={dimensions}
              allowFeatureScope
              onSave={(label, next) =>
                edit(`Free Spins: ${label}`, (current) =>
                  setModeGridEffects(current, fsModeId, next),
                )
              }
            />
          )}
        </div>
      ) : holdSpin ? (
        <div className="studio-grid-mode-body">
          <p className="studio-feature-notice">
            Hold &amp; Spin requires an explicit Grid Effects configuration with
            exactly one Lock weighted coins action targeting its trigger symbol.
          </p>
          {hsOverride ? (
            <GridEffectsConfigForm
              config={hsOverride}
              symbols={symbols}
              dimensions={dimensions}
              allowFeatureScope
              allowLock
              requiredLockSymbolId={holdSpin.symbolId}
              onRestoreDefaultLock={() =>
                edit("Restore Hold & Spin Lock action", (current) =>
                  setModeGridEffects(
                    current,
                    hsModeId,
                    defaultHoldSpinGridEffects(holdSpin.symbolId),
                  ),
                )
              }
              onSave={(label, next) =>
                edit(`Hold & Spin: ${label}`, (current) =>
                  setModeGridEffects(current, hsModeId, next),
                )
              }
            />
          ) : (
            <div className="studio-preview-actions">
              <button
                type="button"
                className="studio-preview-soft"
                onClick={() =>
                  edit("Restore Hold & Spin Lock action", (current) =>
                    setModeGridEffects(
                      current,
                      hsModeId,
                      defaultHoldSpinGridEffects(holdSpin.symbolId),
                    ),
                  )
                }
              >
                Restore default Lock action
              </button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

function upsertWagerMode(draft: LinesDraft, mode: DraftWagerMode): LinesDraft {
  const existing = draft.wagerModes ?? [];
  const index = existing.findIndex((item) => item.id === mode.id);
  const nextModes =
    index >= 0
      ? existing.map((item, idx) => (idx === index ? mode : item))
      : [...existing, mode];
  return cleanupOrphanedWagerModes({
    ...draft,
    wagerModes: nextModes,
  });
}

function WagerCostControl({
  idPrefix,
  label,
  cost,
  presets,
  onSelectCost,
}: {
  readonly idPrefix: string;
  readonly label: string;
  readonly cost: string;
  readonly presets: readonly string[];
  readonly onSelectCost: (nextCostMicros: string) => void;
}) {
  const formattedCurrent = formatWagerMultiple(cost).replace(/×$/u, "");
  const [customInput, setCustomInput] = useState(formattedCurrent);
  const [inputError, setInputError] = useState("");

  useEffect(() => {
    setCustomInput(formatWagerMultiple(cost).replace(/×$/u, ""));
    setInputError("");
  }, [cost]);

  return (
    <div className="studio-wager-cost">
      <div
        className="studio-feature-options studio-wager-presets"
        role="group"
        aria-label={`${label} cost presets`}
      >
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            className={cost === preset ? "studio-preview-soft" : undefined}
            aria-pressed={cost === preset}
            onClick={() => onSelectCost(preset)}
          >
            {formatWagerMultiple(preset)}
          </button>
        ))}
      </div>
      <form
        className="studio-wager-custom-form"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseWagerMultipleToMicros(customInput);
          if (!parsed) {
            setInputError("Enter a multiplier between 1× and 10,000×.");
            return;
          }
          setInputError("");
          onSelectCost(parsed);
        }}
      >
        <label htmlFor={`${idPrefix}-custom-cost`}>
          Custom cost (× base)
          <input
            id={`${idPrefix}-custom-cost`}
            type="text"
            inputMode="decimal"
            value={customInput}
            onChange={(event) => {
              setCustomInput(event.currentTarget.value);
              setInputError("");
            }}
            aria-label={`${label} custom cost`}
          />
        </label>
        <button type="submit" className="studio-preview-outline">
          Apply cost
        </button>
      </form>
      {inputError && (
        <p className="studio-feature-warning" role="alert">
          {inputError}
        </p>
      )}
    </div>
  );
}

export interface WagerModesPanelProps {
  readonly value: LinesDraft;
  readonly edit: Edit;
  readonly onEditAnteReels?: (anteModeId: string) => void;
}

export function WagerModesPanel({
  value,
  edit,
  onEditAnteReels,
}: WagerModesPanelProps) {
  const activeCellsCount = draftActiveCellCount(value);
  const anteMode = value.wagerModes?.find(
    (mode): mode is DraftAnteBetMode => mode.kind === "ante-bet",
  );
  const anteEnabled = Boolean(anteMode?.enabled);

  const enabledFeatures: readonly {
    readonly modeId: string;
    readonly name: string;
    readonly defaultThreshold: number;
    readonly entrySummary: string;
  }[] = [
    ...(value.freeSpins
      ? [
          {
            modeId: value.freeSpins.modeId,
            name: "Free Spins",
            defaultThreshold: value.freeSpins.entryThreshold,
            entrySummary: `Direct Free Spins · ${value.freeSpins.initialSpins} ${value.freeSpins.initialSpins === 1 ? "spin" : "spins"}`,
          },
        ]
      : []),
    ...(value.holdSpin
      ? [
          {
            modeId: value.holdSpin.modeId,
            name: "Hold & Spin",
            defaultThreshold: value.holdSpin.entryThreshold,
            entrySummary: value.holdSpin.carryTriggerHolds
              ? `Direct Hold & Spin · carries ${value.holdSpin.entryThreshold} seeded ${value.holdSpin.entryThreshold === 1 ? "coin" : "coins"}`
              : `Direct Hold & Spin · ${value.holdSpin.initialSpins} resetting ${value.holdSpin.initialSpins === 1 ? "respin" : "respins"}`,
          },
        ]
      : []),
  ];

  const isNaturalLimit = value.maximumReturnPolicy?.kind === "natural-limit";

  return (
    <section
      className="studio-preview-card studio-features studio-wager-panel"
      aria-label="Wager Modes"
      data-tour="features-wager-modes"
    >
      <div className="studio-feature-head">
        <h2>Wager Modes</h2>
        <span className="studio-preview-muted">Ante Bet &amp; Buy Bonus</span>
      </div>

      {/* Ante Bet Section */}
      <div className="studio-wager-section">
        <div className="studio-wager-section-head">
          <div>
            <h3>Ante Bet</h3>
            <p className="studio-preview-muted">
              Optional higher-cost paid spin with boosted trigger odds or lower
              entry thresholds.
            </p>
          </div>
          <label className="studio-feature-switchline studio-wager-toggle">
            <input
              type="checkbox"
              aria-label="Enable Ante Bet"
              checked={anteEnabled}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                edit(
                  checked ? "Enable Ante Bet" : "Disable Ante Bet",
                  (current) => {
                    const existing = current.wagerModes?.find(
                      (mode): mode is DraftAnteBetMode =>
                        mode.kind === "ante-bet",
                    );
                    if (checked) {
                      return upsertWagerMode(
                        current,
                        existing
                          ? { ...existing, enabled: true }
                          : defaultAnteBetMode(),
                      );
                    }
                    if (!existing) return current;
                    return upsertWagerMode(current, {
                      ...existing,
                      enabled: false,
                    });
                  },
                );
              }}
            />
            <span>{anteEnabled ? "Enabled" : "Off"}</span>
          </label>
        </div>

        {anteEnabled && anteMode && (
          <div className="studio-wager-body">
            <WagerCostControl
              idPrefix={`ante-${anteMode.id}`}
              label="Ante Bet"
              cost={anteMode.cost}
              presets={anteBetCostPresets}
              onSelectCost={(nextCost) =>
                edit(
                  `Set Ante Bet cost to ${formatWagerMultiple(nextCost)}`,
                  (current) => {
                    const existing =
                      current.wagerModes?.find(
                        (mode): mode is DraftAnteBetMode =>
                          mode.id === anteMode.id && mode.kind === "ante-bet",
                      ) ?? defaultAnteBetMode();
                    return upsertWagerMode(current, {
                      ...existing,
                      enabled: true,
                      cost: nextCost,
                    });
                  },
                )
              }
            />

            {enabledFeatures.length > 0 && (
              <div className="studio-wager-overrides">
                <span className="studio-feature-field-label">
                  Entry threshold overrides (1–{activeCellsCount})
                </span>
                <div className="studio-wager-override-grid">
                  {enabledFeatures.map((feat) => {
                    const overrideVal =
                      anteMode.triggerOverrides?.[feat.modeId];
                    const effectiveVal = overrideVal ?? feat.defaultThreshold;
                    return (
                      <label
                        key={feat.modeId}
                        className="studio-wager-override-field"
                      >
                        <span>
                          {feat.name} entry
                          <small>
                            {overrideVal !== undefined
                              ? ` (base ${feat.defaultThreshold})`
                              : " (inherited)"}
                          </small>
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={activeCellsCount}
                          step={1}
                          aria-label={`${feat.name} Ante Bet entry threshold`}
                          value={effectiveVal}
                          onChange={(event) => {
                            const nextVal = Number(event.currentTarget.value);
                            if (
                              !Number.isInteger(nextVal) ||
                              nextVal < 1 ||
                              nextVal > activeCellsCount
                            ) {
                              return;
                            }
                            edit(
                              `Set Ante Bet ${feat.name} entry threshold`,
                              (current) => {
                                const existing =
                                  current.wagerModes?.find(
                                    (mode): mode is DraftAnteBetMode =>
                                      mode.id === anteMode.id &&
                                      mode.kind === "ante-bet",
                                  ) ?? defaultAnteBetMode();
                                const nextMap: Record<string, number> = {
                                  ...(existing.triggerOverrides ?? {}),
                                };
                                if (nextVal === feat.defaultThreshold) {
                                  delete nextMap[feat.modeId];
                                } else {
                                  nextMap[feat.modeId] = nextVal;
                                }
                                const nextAnte: DraftAnteBetMode =
                                  Object.keys(nextMap).length > 0
                                    ? {
                                        ...existing,
                                        triggerOverrides: nextMap,
                                      }
                                    : {
                                        id: existing.id,
                                        kind: "ante-bet",
                                        label: existing.label,
                                        enabled: existing.enabled,
                                        cost: existing.cost,
                                      };
                                return upsertWagerMode(current, nextAnte);
                              },
                            );
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="studio-preview-actions studio-wager-actions">
              <button
                type="button"
                className="studio-preview-soft"
                disabled={enabledFeatures.length === 0}
                onClick={() =>
                  edit("Boost Ante Bet trigger symbol", (current) =>
                    boostAnteTriggerReels(current, anteMode.id),
                  )
                }
              >
                Boost trigger symbol
              </button>
              {onEditAnteReels && (
                <button
                  type="button"
                  className="studio-preview-outline"
                  onClick={() => onEditAnteReels(anteMode.id)}
                >
                  Edit Ante Reels ↗
                </button>
              )}
            </div>
            {enabledFeatures.length === 0 && (
              <p className="studio-preview-muted">
                Enable Free Spins or Hold &amp; Spin to boost trigger symbols on
                Ante Bet reels.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Buy Bonus Section */}
      <div className="studio-wager-section studio-preview-line">
        <div className="studio-wager-section-head">
          <div>
            <h3>Buy Bonus</h3>
            <p className="studio-preview-muted">
              Direct entry into an enabled feature without a base spin.
            </p>
          </div>
        </div>

        {enabledFeatures.length === 0 ? (
          <p className="studio-preview-muted studio-wager-empty">
            Enable Free Spins or Hold &amp; Spin above to configure Buy Bonus
            modes.
          </p>
        ) : (
          <div className="studio-wager-buy-list">
            {enabledFeatures.map((feat) => {
              const buyMode = value.wagerModes?.find(
                (mode): mode is DraftBuyBonusMode =>
                  mode.kind === "buy-bonus" &&
                  mode.featureModeId === feat.modeId,
              );
              const buyEnabled = Boolean(buyMode?.enabled);
              const buyCap =
                (buyMode && value.wagerTargets?.[buyMode.id]?.cap) ??
                value.targets.cap;
              const ratio = buyMode
                ? maxPossibleRtpRatio(buyCap, BigInt(buyMode.cost))
                : 0;
              const capLimitsRtp = !isNaturalLimit && buyEnabled && ratio < 1.0;

              return (
                <div
                  key={feat.modeId}
                  className="studio-wager-buy-card"
                  data-buy-feature={feat.modeId}
                >
                  <div className="studio-wager-section-head">
                    <div>
                      <strong>Buy {feat.name}</strong>
                      <p className="studio-preview-muted">
                        {feat.entrySummary}
                      </p>
                    </div>
                    <label className="studio-feature-switchline studio-wager-toggle">
                      <input
                        type="checkbox"
                        aria-label={`Enable Buy ${feat.name}`}
                        checked={buyEnabled}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          edit(
                            checked
                              ? `Enable Buy ${feat.name}`
                              : `Disable Buy ${feat.name}`,
                            (current) => {
                              const existing = current.wagerModes?.find(
                                (mode): mode is DraftBuyBonusMode =>
                                  mode.kind === "buy-bonus" &&
                                  mode.featureModeId === feat.modeId,
                              );
                              if (checked) {
                                return upsertWagerMode(
                                  current,
                                  existing
                                    ? { ...existing, enabled: true }
                                    : defaultBuyBonusMode(feat.modeId),
                                );
                              }
                              if (!existing) return current;
                              return upsertWagerMode(current, {
                                ...existing,
                                enabled: false,
                              });
                            },
                          );
                        }}
                      />
                      <span>{buyEnabled ? "Enabled" : "Off"}</span>
                    </label>
                  </div>

                  {buyEnabled && buyMode && (
                    <div className="studio-wager-body">
                      <WagerCostControl
                        idPrefix={`buy-${feat.modeId}`}
                        label={`Buy ${feat.name}`}
                        cost={buyMode.cost}
                        presets={buyBonusCostPresets}
                        onSelectCost={(nextCost) =>
                          edit(
                            `Set Buy ${feat.name} cost to ${formatWagerMultiple(nextCost)}`,
                            (current) => {
                              const existing =
                                current.wagerModes?.find(
                                  (mode): mode is DraftBuyBonusMode =>
                                    mode.id === buyMode.id &&
                                    mode.kind === "buy-bonus",
                                ) ?? defaultBuyBonusMode(feat.modeId);
                              return upsertWagerMode(current, {
                                ...existing,
                                enabled: true,
                                cost: nextCost,
                              });
                            },
                          )
                        }
                      />

                      <div
                        className={
                          capLimitsRtp
                            ? "studio-feature-warning studio-wager-cap-indicator"
                            : "studio-wager-cap-indicator"
                        }
                        data-warning={capLimitsRtp ? "true" : undefined}
                        role="status"
                      >
                        {isNaturalLimit ? (
                          <span>
                            Max RTP: uncapped (Natural limit policy) · cost{" "}
                            {formatWagerMultiple(buyMode.cost)}
                          </span>
                        ) : (
                          <span>
                            Max RTP: {(ratio * 100).toFixed(1)}% (cap{" "}
                            {formatWagerMultiple(buyCap)} / cost{" "}
                            {formatWagerMultiple(buyMode.cost)})
                            {capLimitsRtp
                              ? " — cap is below Buy Bonus cost; raise target cap or lower cost."
                              : ""}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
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
  const lastHsIncrementRef = useRef(1);

  const config = value.freeSpins;
  const holdSpin = value.holdSpin;
  if (config && config.multiplierIncrement > 0) {
    lastNonZeroIncrementRef.current = config.multiplierIncrement;
  }
  if (holdSpin && holdSpin.multiplierIncrement > 0) {
    lastHsIncrementRef.current = holdSpin.multiplierIncrement;
  }

  const effectiveSelected: FeaturePart =
    !config && holdSpin
      ? selected.startsWith("hs-") || selected === "base"
        ? selected
        : "hs-entry"
      : config && !holdSpin
        ? selected.startsWith("hs-")
          ? "entry"
          : selected
        : selected;

  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const triggerSymbol = config
    ? (symbols.find(({ id }) => id === config.symbolId) ??
      value.symbols.find(({ id }) => id === config.symbolId) ??
      symbols[0])
    : undefined;
  const hsTriggerSymbol = holdSpin
    ? (symbols.find(({ id }) => id === holdSpin.symbolId) ??
      value.symbols.find(({ id }) => id === holdSpin.symbolId) ??
      symbols[0])
    : undefined;
  const baseSymbol =
    symbols.find(
      ({ id }) =>
        id === "diamond" &&
        id !== triggerSymbol?.id &&
        id !== hsTriggerSymbol?.id,
    ) ??
    symbols.find(
      ({ id }) => id !== triggerSymbol?.id && id !== hsTriggerSymbol?.id,
    ) ??
    triggerSymbol ??
    hsTriggerSymbol;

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

  function patchHoldSpin(label: string, patch: Partial<DraftHoldSpinConfig>) {
    if (!holdSpin) return;
    edit(label, (current) => ({
      ...current,
      holdSpin: { ...holdSpin, ...patch },
    }));
  }

  function enableFreeSpins() {
    const symbol = symbols.find(({ id }) => id === "star") ?? symbols[0];
    if (!symbol) return;
    const maxCells = draftActiveCellCount(value);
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
        ...(current.holdSpin !== undefined && { priority: 100 }),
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

  function enableHoldSpin() {
    const preferred =
      symbols.find(
        ({ id }) => id === "bell" && id !== value.freeSpins?.symbolId,
      ) ??
      symbols.find(({ id }) => id !== value.freeSpins?.symbolId) ??
      symbols[0];
    if (!preferred) return;
    const maxCells = draftActiveCellCount(value);
    const threshold = Math.min(3, Math.max(1, maxCells));
    setView("Flow");
    setSelected("hs-entry");
    setStep(0);
    edit("Enable Hold & Spin", (current) => {
      const existingHsGe = current.modeOverrides?.[holdSpinModeId]?.gridEffects;
      const withGe = existingHsGe
        ? current
        : setModeGridEffects(
            current,
            holdSpinModeId,
            defaultHoldSpinGridEffects(preferred.id),
          );
      return {
        ...withGe,
        ...(!withGe.winRules && {
          winRules: classicWinRules,
          autoHoldSpinWinRules: true,
        }),
        ...(withGe.freeSpins &&
          withGe.freeSpins.priority === undefined && {
            freeSpins: { ...withGe.freeSpins, priority: 100 },
          }),
        holdSpin: {
          modeId: holdSpinModeId,
          priority: 50,
          symbolId: preferred.id,
          entryThreshold: threshold,
          initialSpins: 3,
          carryTriggerHolds: true,
          initialMultiplier: 1,
          multiplierIncrement: 0,
        },
      };
    });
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

  if (!config && !holdSpin && value.gridEffects) {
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
            onEnableHoldSpin={enableHoldSpin}
          />
          {error && <p role="alert">{error}</p>}
        </section>
        {WAGER_MODES_UI_ENABLED && (
          <WagerModesPanel
            value={value}
            edit={edit}
            onEditAnteReels={(anteId) => openGameSubView("Reels", anteId)}
          />
        )}
        <div className="studio-feature-meta">
          <MathIdentity key={id} value={value} />
        </div>
      </div>
    );
  }

  if (!config && !holdSpin) {
    const symbol = symbols.find(({ id }) => id === "star") ?? symbols[0];
    return (
      <div className="studio-features-stack">
        <StageInspector title="Inspector">
          <div className="studio-feature-inspector">
            <h2>Features</h2>
            <p>
              Enable Free Spins, Hold &amp; Spin, Grid Effects, or compose them
              together with explicit trigger priorities and interactive round
              replays here.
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
            Add Free Spins, Hold &amp; Spin, or Grid Effects — or compose all
            three together with any Win Rules layout.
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
              className="studio-preview-soft"
              disabled={!symbol}
              onClick={enableHoldSpin}
            >
              Enable Hold &amp; Spin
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
        {WAGER_MODES_UI_ENABLED && (
          <WagerModesPanel
            value={value}
            edit={edit}
            onEditAnteReels={(anteId) => openGameSubView("Reels", anteId)}
          />
        )}
        <div className="studio-feature-meta">
          <MathIdentity key={id} value={value} />
        </div>
      </div>
    );
  }

  const cardHeading =
    config && holdSpin
      ? "Features · Free Spins & Hold & Spin"
      : config
        ? "Free Spins"
        : "Hold & Spin";

  const showHoldSpinInspector =
    holdSpin !== undefined && (!config || effectiveSelected.startsWith("hs-"));

  return (
    <div className="studio-features-stack">
      <StageInspector title="Inspector">
        {view === "Test" && config ? (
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
        ) : view === "Test" && holdSpin ? (
          <div
            className="studio-feature-inspector"
            data-tour="features-inspector"
          >
            <h2>Hold &amp; Spin test</h2>
            <p>
              Run seeded rounds or forced scenarios to verify carry-lock,
              resetting respin counters, full-grid bonuses, and deferred locked
              coin settlement.
            </p>
            <div className="studio-preview-line">
              <div className="studio-feature-row">
                <span>Trigger</span>
                <b>
                  {holdSpin.entryThreshold}+{" "}
                  {pluralizeSymbol(
                    hsTriggerSymbol?.name ?? holdSpin.symbolId,
                    holdSpin.entryThreshold,
                  )}
                </b>
              </div>
              <div className="studio-feature-row">
                <span>Reset counter</span>
                <b>{holdSpin.initialSpins} respins</b>
              </div>
              <div className="studio-feature-row">
                <span>Full-grid bonus</span>
                <b>
                  {holdSpin.fullGridBonus
                    ? formatAmount(BigInt(holdSpin.fullGridBonus))
                    : "Off"}
                </b>
              </div>
            </div>
            <button
              type="button"
              className="studio-preview-soft studio-preview-full"
              onClick={() => {
                setSelected("hs-entry");
                switchView("Flow");
              }}
            >
              Edit Hold &amp; Spin
            </button>
          </div>
        ) : showHoldSpinInspector ? (
          <HoldSpinPartInspector
            value={value}
            holdSpin={holdSpin}
            symbols={symbols}
            triggerSymbol={hsTriggerSymbol}
            selected={
              effectiveSelected === "hs-entry" ||
              effectiveSelected === "hs-feature" ||
              effectiveSelected === "hs-credit" ||
              effectiveSelected === "hs-exit" ||
              effectiveSelected === "base"
                ? effectiveSelected
                : "hs-entry"
            }
            lastNonZeroIncrement={lastHsIncrementRef.current}
            onSelectPart={(part) => {
              setError("");
              setSelected(part);
            }}
            onPatchHoldSpin={patchHoldSpin}
            onOpenGameView={openGameSubView}
            edit={edit}
          />
        ) : config ? (
          <FeaturePartInspector
            value={value}
            config={config}
            symbols={symbols}
            triggerSymbol={triggerSymbol}
            selected={effectiveSelected}
            lastNonZeroIncrement={lastNonZeroIncrementRef.current}
            onSelectPart={(part) => {
              setError("");
              setSelected(part);
            }}
            onPatchConfig={patchConfig}
            onOpenGameView={openGameSubView}
            edit={edit}
          />
        ) : null}
      </StageInspector>

      <section
        className="studio-preview-card studio-features"
        data-tour="features-workspace"
      >
        <div className="studio-feature-head">
          <h2>{cardHeading}</h2>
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
          config && holdSpin ? (
            <SiblingFeaturesFlow
              value={value}
              freeSpins={config}
              holdSpin={holdSpin}
              baseSymbol={baseSymbol}
              fsTriggerSymbol={triggerSymbol}
              hsTriggerSymbol={hsTriggerSymbol}
              selected={effectiveSelected}
              onSelect={selectPart}
            />
          ) : config ? (
            <FeatureFlow
              value={value}
              config={config}
              baseSymbol={baseSymbol}
              triggerSymbol={triggerSymbol}
              selected={effectiveSelected}
              onSelect={selectPart}
            />
          ) : holdSpin ? (
            <HoldSpinFlow
              value={value}
              holdSpin={holdSpin}
              baseSymbol={baseSymbol}
              triggerSymbol={hsTriggerSymbol}
              selected={effectiveSelected}
              onSelect={selectPart}
            />
          ) : null
        ) : view === "Rules" ? (
          config && holdSpin ? (
            <>
              {orderedSiblingKinds(config, holdSpin).map((kind, idx) =>
                kind === "free-spins" ? (
                  <FeatureRulesList
                    key="free-spins"
                    value={value}
                    config={config}
                    symbolName={triggerSymbol?.name ?? config.symbolId}
                    selected={effectiveSelected}
                    onSelect={selectPart}
                    heading={`#${idx + 1} Free Spins · Priority ${config.priority ?? 0}`}
                  />
                ) : (
                  <HoldSpinRulesList
                    key="hold-spin"
                    holdSpin={holdSpin}
                    symbolName={hsTriggerSymbol?.name ?? holdSpin.symbolId}
                    selected={effectiveSelected}
                    onSelect={selectPart}
                    heading={`#${idx + 1} Hold & Spin · Priority ${holdSpin.priority}`}
                  />
                ),
              )}
            </>
          ) : config ? (
            <FeatureRulesList
              value={value}
              config={config}
              symbolName={triggerSymbol?.name ?? config.symbolId}
              selected={effectiveSelected}
              onSelect={selectPart}
            />
          ) : holdSpin ? (
            <HoldSpinRulesList
              holdSpin={holdSpin}
              symbolName={hsTriggerSymbol?.name ?? holdSpin.symbolId}
              selected={effectiveSelected}
              onSelect={selectPart}
            />
          ) : null
        ) : (
          <div data-tour="features-test-panel">
            {config && triggerSymbol && (
              <FeatureSampleReplay
                config={config}
                triggerSymbol={triggerSymbol}
                dimensions={draftDimensions(value)}
                {...(value.winRules?.layout !== undefined && {
                  layout: value.winRules.layout,
                })}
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
          freeSpins={config}
          holdSpin={holdSpin}
          symbols={symbols}
          edit={edit}
        />
      )}

      {view !== "Test" && WAGER_MODES_UI_ENABLED && (
        <WagerModesPanel
          value={value}
          edit={edit}
          onEditAnteReels={(anteId) => openGameSubView("Reels", anteId)}
        />
      )}

      <div className="studio-feature-meta">
        <div className="studio-feature-meta-row">
          <MathIdentity key={`math-${id}`} value={value} />
          <div className="studio-preview-actions">
            {!config && (
              <button
                type="button"
                className="studio-preview-soft"
                disabled={symbols.length === 0}
                onClick={enableFreeSpins}
              >
                Enable Free Spins
              </button>
            )}
            {!holdSpin && (
              <button
                type="button"
                className="studio-preview-soft"
                disabled={symbols.length === 0}
                onClick={enableHoldSpin}
              >
                Enable Hold &amp; Spin
              </button>
            )}
            {config && (
              <button
                type="button"
                className="studio-preview-outline studio-feature-disable"
                onClick={() => edit("Disable Free Spins", withoutFreeSpins)}
              >
                Disable Free Spins
              </button>
            )}
            {holdSpin && (
              <button
                type="button"
                className="studio-preview-outline studio-feature-disable"
                onClick={() => edit("Disable Hold & Spin", withoutHoldSpin)}
              >
                Disable Hold &amp; Spin
              </button>
            )}
          </div>
        </div>
        {view !== "Test" && (
          <ScopedState
            {...(config !== undefined && { config })}
            {...(holdSpin !== undefined && { holdSpin })}
          />
        )}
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
  modeId: requestedModeId,
  modeName = "Free Spins",
  edit,
}: {
  value: LinesDraft;
  modeId?: string;
  modeName?: string;
  edit: (label: string, change: (current: LinesDraft) => unknown) => void;
}) {
  const modeId = requestedModeId ?? value.freeSpins?.modeId ?? "free-spins";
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
            edit(`Edit ${modeName} weights`, (current) =>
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
            edit(`Restore ${modeName} inheritance`, (current) =>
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
            edit(`Override ${modeName} source`, (current) =>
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
