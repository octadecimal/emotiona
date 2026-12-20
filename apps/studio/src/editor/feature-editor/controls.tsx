import { useState } from "react";
import { freeSpinsFields } from "../../round-contract/free-spins";
import { formatAmount } from "../../round-player/frame";
import type {
  DraftFreeSpinsConfig,
  DraftHoldSpinConfig,
  LinesSymbol,
} from "../../model/lines-draft";
import type { NumericField } from "./presets";

export function OptionPills({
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

export function CustomValuesDisclosure({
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

export function ScopedState({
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
