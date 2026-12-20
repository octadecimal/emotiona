import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { CloseIcon, PreferencesIcon } from "./icons";
import { CURRENCY_SPECS } from "../preferences/format";
import { playTestChime, unlockAudio } from "../preferences/sound-engine";
import {
  resetPreferences,
  updatePreferences,
  usePreference,
} from "../preferences/store";
import {
  CURRENCY_CODES,
  DEFAULT_STUDIO_PREFERENCES,
  MAX_BASE_STAKE,
  type CurrencyCode,
  type LayoutWidthPreference,
  type MetricPrecision,
  type MotionPreference,
  type PayoutUnitMode,
  type SoundCategory,
  type StudioPreferences,
} from "../preferences/types";
import "./preferences-menu.css";

export interface PreferencesMenuProps {
  readonly phone: boolean;
  readonly sandbox?: boolean | undefined;
  readonly wideToggleAvailable?: boolean | undefined;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly className?: string | undefined;
  readonly hideTrigger?: boolean | undefined;
  readonly returnFocusRef?: RefObject<HTMLElement | null> | undefined;
}

interface RadioOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

const MOTION_OPTIONS: readonly RadioOption<MotionPreference>[] = [
  { value: "system", label: "System" },
  { value: "reduced", label: "Reduced" },
  { value: "full", label: "Full" },
];

const LAYOUT_WIDTH_OPTIONS: readonly RadioOption<LayoutWidthPreference>[] = [
  { value: "wide", label: "Full width" },
  { value: "centered", label: "Centered" },
];

const PAYOUT_UNIT_OPTIONS: readonly RadioOption<PayoutUnitMode>[] = [
  { value: "multiplier", label: "Multipliers (×)" },
  { value: "currency", label: "Currency" },
];

const PRECISION_OPTIONS: readonly RadioOption<MetricPrecision>[] = [
  { value: "standard", label: "Standard" },
  { value: "high", label: "High (4 dec.)" },
];

const SOUND_CATEGORY_ITEMS: readonly {
  readonly category: SoundCategory;
  readonly label: string;
}[] = [
  { category: "playtest", label: "Playtest spins & wins" },
  { category: "generation", label: "Generate bucket milestones" },
  { category: "optimization", label: "Optimize GA breakthroughs & target" },
];

const STANDARD_STAKE_PRESETS = [0.2, 0.5, 1, 2, 5, 10] as const;
const JPY_STAKE_PRESETS = [100, 200, 500, 1000] as const;

function isDefaultPreferences(prefs: StudioPreferences): boolean {
  const defaults = DEFAULT_STUDIO_PREFERENCES;
  return (
    prefs.sound.enabled === defaults.sound.enabled &&
    prefs.sound.volume === defaults.sound.volume &&
    prefs.sound.categories.playtest === defaults.sound.categories.playtest &&
    prefs.sound.categories.generation ===
      defaults.sound.categories.generation &&
    prefs.sound.categories.optimization ===
      defaults.sound.categories.optimization &&
    prefs.motion === defaults.motion &&
    prefs.layoutWidth === defaults.layoutWidth &&
    prefs.display.unitMode === defaults.display.unitMode &&
    prefs.display.currency === defaults.display.currency &&
    prefs.display.baseStake === defaults.display.baseStake &&
    prefs.display.precision === defaults.display.precision
  );
}

function formatPresetLabel(currency: CurrencyCode, amount: number): string {
  const spec = CURRENCY_SPECS[currency];
  if (currency === "JPY" || Number.isInteger(amount)) {
    return `${spec.symbol}${amount}`;
  }
  return `${spec.symbol}${amount.toFixed(2)}`;
}

function SegmentedRadioGroup<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  readonly ariaLabel: string;
  readonly value: T;
  readonly options: readonly RadioOption<T>[];
  readonly onChange: (next: T) => void;
}) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextOption = options[nextIndex];
    if (!nextOption) return;
    onChange(nextOption.value);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="studio-prefs-segmented"
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              buttonRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="studio-prefs-segment"
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function SwitchRow({
  label,
  checked,
  describedBy,
  onToggle,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly describedBy?: string | undefined;
  readonly onToggle: () => void;
}) {
  const labelId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      className="studio-prefs-switch-row"
      onClick={onToggle}
    >
      <span id={labelId} className="studio-prefs-row-label">
        {label}
      </span>
      <span className="studio-prefs-switch-track" aria-hidden="true">
        <span className="studio-prefs-switch-thumb" />
      </span>
    </button>
  );
}

function SoundSection() {
  const enabled = usePreference((p) => p.sound.enabled);
  const volume = usePreference((p) => p.sound.volume);
  const playtest = usePreference((p) => p.sound.categories.playtest);
  const generation = usePreference((p) => p.sound.categories.generation);
  const optimization = usePreference((p) => p.sound.categories.optimization);
  const mutedNoteId = useId();

  const categoryValues: Readonly<Record<SoundCategory, boolean>> = {
    playtest,
    generation,
    optimization,
  };
  const volumePercent = Math.round(volume * 100);
  const testDisabled = !enabled || volume <= 0;

  return (
    <section className="studio-prefs-section" aria-label="Sound">
      <h3 className="studio-prefs-section-title">Sound</h3>
      <SwitchRow
        label="Master sound"
        checked={enabled}
        onToggle={() => {
          const next = !enabled;
          updatePreferences({ sound: { enabled: next } });
          if (next) unlockAudio();
        }}
      />
      <div
        className="studio-prefs-volume-row"
        data-muted={enabled ? undefined : "true"}
      >
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={volumePercent}
          aria-label="Master volume"
          aria-valuetext={`${volumePercent}%`}
          className="studio-prefs-slider"
          onChange={(event) => {
            const nextPct = Number(event.currentTarget.value);
            if (!Number.isFinite(nextPct)) return;
            updatePreferences({
              sound: { volume: Math.min(1, Math.max(0, nextPct / 100)) },
            });
          }}
        />
        <span className="studio-prefs-volume-value" aria-live="off">
          {volumePercent}%
        </span>
        <button
          type="button"
          className="studio-prefs-test-btn"
          disabled={testDisabled}
          onClick={() => playTestChime()}
        >
          Test
        </button>
      </div>
      {!enabled && (
        <p id={mutedNoteId} className="studio-prefs-note">
          Muted by master sound
        </p>
      )}
      <div
        className="studio-prefs-categories"
        data-master-muted={enabled ? undefined : "true"}
      >
        {SOUND_CATEGORY_ITEMS.map(({ category, label }) => {
          const checked = categoryValues[category];
          return (
            <SwitchRow
              key={category}
              label={label}
              checked={checked}
              describedBy={enabled ? undefined : mutedNoteId}
              onToggle={() => {
                updatePreferences({
                  sound: { categories: { [category]: !checked } },
                });
              }}
            />
          );
        })}
      </div>
    </section>
  );
}

function MotionSection() {
  const motion = usePreference((p) => p.motion);
  return (
    <section className="studio-prefs-section" aria-label="Motion">
      <h3 className="studio-prefs-section-title">Motion</h3>
      <SegmentedRadioGroup
        ariaLabel="Motion"
        value={motion}
        options={MOTION_OPTIONS}
        onChange={(next) => updatePreferences({ motion: next })}
      />
    </section>
  );
}

function LayoutSection({
  wideToggleAvailable,
}: {
  readonly wideToggleAvailable: boolean | undefined;
}) {
  const layoutWidth = usePreference((p) => p.layoutWidth);
  return (
    <section className="studio-prefs-section" aria-label="Layout">
      <h3 className="studio-prefs-section-title">Layout</h3>
      <SegmentedRadioGroup
        ariaLabel="Desktop layout width"
        value={layoutWidth}
        options={LAYOUT_WIDTH_OPTIONS}
        onChange={(next) => updatePreferences({ layoutWidth: next })}
      />
      {wideToggleAvailable === false && (
        <p className="studio-prefs-note">Applies on screens ≥ 1260px</p>
      )}
    </section>
  );
}

/** Smallest base stake a member can enter: one whole yen, or one cent. */
function minBaseStakeFor(currency: CurrencyCode): number {
  return currency === "JPY" ? 1 : 0.01;
}

function isCommittableStake(value: number, minStake: number): boolean {
  return Number.isFinite(value) && value >= minStake && value <= MAX_BASE_STAKE;
}

function clampStake(value: number, minStake: number): number {
  return Math.min(MAX_BASE_STAKE, Math.max(minStake, value));
}

function DisplaySection() {
  const unitMode = usePreference((p) => p.display.unitMode);
  const currency = usePreference((p) => p.display.currency);
  const baseStake = usePreference((p) => p.display.baseStake);
  const precision = usePreference((p) => p.display.precision);
  const currencySelectId = useId();
  const baseStakeInputId = useId();

  const [stakeDraft, setStakeDraft] = useState(() => String(baseStake));

  useEffect(() => {
    setStakeDraft((previous) => {
      const parsed = Number(previous);
      if (Number.isFinite(parsed) && parsed === baseStake) return previous;
      return String(baseStake);
    });
  }, [baseStake]);

  const presets =
    currency === "JPY" ? JPY_STAKE_PRESETS : STANDARD_STAKE_PRESETS;
  const minStake = minBaseStakeFor(currency);

  return (
    <section className="studio-prefs-section" aria-label="Display">
      <h3 className="studio-prefs-section-title">Display</h3>
      <div className="studio-prefs-field-group">
        <span className="studio-prefs-field-label">Payout units</span>
        <SegmentedRadioGroup
          ariaLabel="Payout units"
          value={unitMode}
          options={PAYOUT_UNIT_OPTIONS}
          onChange={(next) =>
            updatePreferences({ display: { unitMode: next } })
          }
        />
      </div>
      {unitMode === "currency" && (
        <div className="studio-prefs-currency-panel">
          <div className="studio-prefs-currency-row">
            <label
              className="studio-prefs-field-group"
              htmlFor={currencySelectId}
            >
              <span className="studio-prefs-field-label">Currency</span>
              <select
                id={currencySelectId}
                aria-label="Currency"
                value={currency}
                onChange={(event) => {
                  const next = event.currentTarget.value as CurrencyCode;
                  if (CURRENCY_CODES.includes(next)) {
                    // Raise a sub-yen stake so JPY never displays ¥0.
                    const nextStake = Math.max(
                      baseStake,
                      minBaseStakeFor(next),
                    );
                    updatePreferences({
                      display: { currency: next, baseStake: nextStake },
                    });
                    if (nextStake !== baseStake) {
                      setStakeDraft(String(nextStake));
                    }
                  }
                }}
              >
                {CURRENCY_CODES.map((code) => {
                  const spec = CURRENCY_SPECS[code];
                  return (
                    <option key={code} value={code}>
                      {code} ({spec.symbol})
                    </option>
                  );
                })}
              </select>
            </label>
            <label
              className="studio-prefs-field-group"
              htmlFor={baseStakeInputId}
            >
              <span className="studio-prefs-field-label">Base stake</span>
              <input
                id={baseStakeInputId}
                type="number"
                inputMode="decimal"
                min={minStake}
                max={MAX_BASE_STAKE}
                step="any"
                aria-label="Base stake"
                value={stakeDraft}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  setStakeDraft(raw);
                  const parsed = Number(raw);
                  if (isCommittableStake(parsed, minStake)) {
                    updatePreferences({ display: { baseStake: parsed } });
                  }
                }}
                onBlur={() => {
                  const parsed = Number(stakeDraft);
                  if (Number.isFinite(parsed) && parsed > 0) {
                    const clamped = clampStake(parsed, minStake);
                    updatePreferences({ display: { baseStake: clamped } });
                    setStakeDraft(String(clamped));
                  } else {
                    setStakeDraft(String(baseStake));
                  }
                }}
              />
            </label>
          </div>
          <div
            className="studio-prefs-presets"
            role="group"
            aria-label="Base stake presets"
          >
            {presets.map((amount) => (
              <button
                key={amount}
                type="button"
                className="studio-prefs-preset"
                aria-pressed={baseStake === amount}
                onClick={() => {
                  updatePreferences({ display: { baseStake: amount } });
                  setStakeDraft(String(amount));
                }}
              >
                {formatPresetLabel(currency, amount)}
              </button>
            ))}
          </div>
          <p className="studio-prefs-note">
            Display only — math, inputs &amp; exports stay exact 1×
          </p>
        </div>
      )}
      <div className="studio-prefs-field-group">
        <span className="studio-prefs-field-label">Metric precision</span>
        <SegmentedRadioGroup
          ariaLabel="Metric precision"
          value={precision}
          options={PRECISION_OPTIONS}
          onChange={(next) =>
            updatePreferences({ display: { precision: next } })
          }
        />
      </div>
    </section>
  );
}

function ResetFooter() {
  const isDefault = usePreference(isDefaultPreferences);
  return (
    <div className="studio-prefs-footer">
      <button
        type="button"
        className="studio-prefs-reset-btn"
        disabled={isDefault}
        onClick={() => resetPreferences()}
      >
        Reset to defaults
      </button>
    </div>
  );
}

function PreferencesPanelContent({
  phone,
  inDialog,
  sandbox,
  wideToggleAvailable,
  onClose,
}: {
  readonly phone: boolean;
  readonly inDialog: boolean;
  readonly sandbox: boolean;
  readonly wideToggleAvailable: boolean | undefined;
  readonly onClose: () => void;
}) {
  return (
    <div className="studio-prefs-body">
      <div className="studio-prefs-head">
        <div className="studio-prefs-head-title">
          {inDialog ? (
            <Dialog.Title asChild>
              <h2 className="ui-heading studio-prefs-title">Preferences</h2>
            </Dialog.Title>
          ) : (
            <h2 className="ui-heading studio-prefs-title">Preferences</h2>
          )}
          {sandbox && (
            <span className="ui-chip ui-chip-good studio-prefs-sandbox-badge">
              Tour sandbox · session only
            </span>
          )}
        </div>
        {phone && (
          <button
            type="button"
            className="button button-icon studio-prefs-close"
            aria-label="Close preferences"
            title="Close preferences"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        )}
      </div>
      <SoundSection />
      <MotionSection />
      <LayoutSection wideToggleAvailable={wideToggleAvailable} />
      <DisplaySection />
      <ResetFooter />
    </div>
  );
}

export function PreferencesMenu({
  phone,
  sandbox = false,
  wideToggleAvailable,
  open,
  onOpenChange,
  className,
  hideTrigger = false,
  returnFocusRef,
}: PreferencesMenuProps) {
  const soundEnabled = usePreference((p) => p.sound.enabled);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const isControlled = open !== undefined;
  const resolvedOpen = isControlled ? open : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const triggerClassName = className
    ? `studio-preview-tool-button studio-prefs-trigger ${className}`
    : "studio-preview-tool-button studio-prefs-trigger";

  const focusTarget = returnFocusRef ?? triggerRef;

  if (phone) {
    return (
      <>
        {!hideTrigger && (
          <button
            ref={triggerRef}
            type="button"
            className={triggerClassName}
            aria-label="Preferences"
            data-tooltip="Preferences"
            data-muted={soundEnabled ? undefined : "true"}
            aria-haspopup="dialog"
            aria-expanded={resolvedOpen}
            onClick={() => setOpen(!resolvedOpen)}
          >
            <PreferencesIcon className="studio-preview-tool-icon" />
            <span className="studio-preview-tool-label">Preferences</span>
            {!soundEnabled && (
              <span className="studio-prefs-muted-dot" aria-hidden="true" />
            )}
          </button>
        )}
        <Dialog.Root open={resolvedOpen} modal onOpenChange={setOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="ui-scrim studio-preview-sheet-scrim" />
            <Dialog.Content
              className="studio-preview ui-sheet studio-preview-sheet studio-prefs-sheet"
              data-studio-dialog=""
              aria-label="Studio preferences"
              aria-labelledby={undefined}
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                if (focusTarget.current?.isConnected) {
                  event.preventDefault();
                  focusTarget.current.focus();
                }
              }}
            >
              <PreferencesPanelContent
                phone
                inDialog
                sandbox={sandbox}
                wideToggleAvailable={wideToggleAvailable}
                onClose={() => setOpen(false)}
              />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }

  if (hideTrigger) {
    return (
      <Dialog.Root open={resolvedOpen} modal onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="ui-scrim" />
          <Dialog.Content
            className="studio-preview ui-dialog studio-prefs-popover studio-prefs-dialog"
            data-studio-dialog=""
            aria-label="Studio preferences"
            aria-labelledby={undefined}
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              if (focusTarget.current?.isConnected) {
                event.preventDefault();
                focusTarget.current.focus();
              }
            }}
          >
            <PreferencesPanelContent
              phone={false}
              inDialog
              sandbox={sandbox}
              wideToggleAvailable={wideToggleAvailable}
              onClose={() => setOpen(false)}
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Popover.Root open={resolvedOpen} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className={triggerClassName}
          aria-label="Preferences"
          data-tooltip="Preferences"
          data-muted={soundEnabled ? undefined : "true"}
        >
          <PreferencesIcon className="studio-preview-tool-icon" />
          <span className="studio-preview-tool-label">Preferences</span>
          {!soundEnabled && (
            <span className="studio-prefs-muted-dot" aria-hidden="true" />
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          role="dialog"
          data-studio-dialog=""
          aria-label="Studio preferences"
          className="studio-preview ui-menu studio-prefs-popover"
        >
          <PreferencesPanelContent
            phone={false}
            inDialog={false}
            sandbox={sandbox}
            wideToggleAvailable={wideToggleAvailable}
            onClose={() => setOpen(false)}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
