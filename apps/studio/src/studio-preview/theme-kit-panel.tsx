import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { AssetUpload } from "./asset-upload";
import { useStudioSelector, useStudioValue } from "./draft";
import type { StudioDraft } from "./draft";
import { draftDimensions } from "./lines-draft";
import type { LinesDraft } from "./lines-draft";
import { GameLogo, SymbolGlyph } from "./symbol-glyph";
import {
  artworkFits,
  badgeStyles,
  normalizeHexColor,
  paletteKeys,
  symbolFrames,
  themeKitCssVars,
  themePresetIds,
  themePresetLabels,
  themePresets,
  withThemeKit,
  withoutLogo,
} from "./theme-kit";
import type { ThemePalette, VisualThemeKit } from "./theme-kit";
import "./theme-kit.css";

type Draft = StudioDraft<LinesDraft>;
type PaletteKey = keyof ThemePalette;

export const paletteLabels: Readonly<Record<PaletteKey, string>> = {
  cabinetBg: "Cabinet background",
  cabinetBorder: "Cabinet border",
  reelBg: "Reel background",
  cellBg: "Cell background",
  cellBorder: "Cell border",
  accentColor: "Accent",
  winGlowColor: "Win glow",
  featureAccentColor: "Feature accent",
};

const defaultThemeKit = themePresets["studio-slate"];

const title = (value: string) =>
  `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

function changeThemeKit(change: (kit: VisualThemeKit) => VisualThemeKit) {
  return (value: LinesDraft) =>
    withThemeKit(value, change(value.themeKit ?? defaultThemeKit));
}

/** Text color that stays readable on a chosen background. */
function inkOn(background: string) {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(background.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.18
    ? "#0b0f16"
    : "#ffffff";
}

function PaletteField({
  draft,
  field,
  color,
  pending,
}: {
  draft: Draft;
  field: PaletteKey;
  color: string;
  pending: boolean;
}) {
  const label = paletteLabels[field];
  const pickerRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<ReturnType<Draft["beginEdit"]> | null>(null);
  const [text, setText] = useState<string | null>(null);

  function finish() {
    editRef.current?.commit();
    editRef.current = null;
  }

  // Dragging in a color picker sends many input events. The native change
  // event marks the end, so one pick becomes one undo step.
  useEffect(() => {
    const picker = pickerRef.current;
    picker?.addEventListener("change", finish);
    return () => {
      picker?.removeEventListener("change", finish);
      finish();
    };
  }, []);

  function update(next: string) {
    if (draft.pending.get()) return;
    if (!editRef.current?.active())
      editRef.current = draft.beginEdit(`Change ${label.toLowerCase()} color`);
    editRef.current.update((value) => {
      const kit = value.themeKit ?? defaultThemeKit;
      return kit.palette[field] === next
        ? value
        : withThemeKit(value, {
            ...kit,
            presetId: "custom",
            palette: { ...kit.palette, [field]: next },
          });
    });
  }

  return (
    <div className="studio-theme-color" role="group" aria-label={label}>
      <span>{label}</span>
      <input
        ref={pickerRef}
        type="color"
        aria-label={`${label} color`}
        value={color}
        disabled={pending}
        onChange={(event) => update(event.currentTarget.value)}
        onBlur={finish}
      />
      <input
        type="text"
        aria-label={`${label} hex`}
        aria-invalid={text !== null}
        value={text ?? color}
        maxLength={7}
        spellCheck={false}
        autoComplete="off"
        disabled={pending}
        onChange={(event) => {
          const input = event.currentTarget.value;
          const next = normalizeHexColor(input);
          setText(next ? null : input);
          if (next) {
            update(next);
            finish();
          }
        }}
        onBlur={() => setText(null)}
      />
    </div>
  );
}

function Choices<T extends string>({
  label,
  options,
  value,
  pending,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  pending: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div className="studio-theme-choice">
      <span>{label}</span>
      <div className="studio-theme-choices" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className="studio-preview-outline"
            aria-pressed={value === option}
            disabled={pending}
            onClick={() => {
              if (option !== value) onChange(option);
            }}
          >
            {title(option)}
          </button>
        ))}
      </div>
    </div>
  );
}

function ThemePreview({
  value,
  kit,
}: {
  value: LinesDraft;
  kit: VisualThemeKit;
}) {
  const symbols = value.symbols.filter(({ enabled }) => enabled);
  const reels = Math.min(5, draftDimensions(value).reels);
  const cells = Array.from({ length: reels * 3 }, (_, index) => ({
    index,
    symbol: symbols[index % symbols.length],
    win: Math.floor(index / reels) === 1 && index % reels < 3,
  }));
  return (
    <div
      className="studio-theme-preview"
      role="img"
      aria-label={`${themePresetLabels[kit.presetId]} theme preview`}
      data-symbol-frame={kit.symbolFrame}
      data-badge-style={kit.badgeStyle}
      style={
        {
          ...themeKitCssVars(kit),
          "--theme-accent-ink": inkOn(kit.palette.accentColor),
          "--theme-feature-ink": inkOn(kit.palette.featureAccentColor),
        } as CSSProperties
      }
    >
      {kit.logoAssetId && <GameLogo assetId={kit.logoAssetId} />}
      <div
        className="studio-theme-reels"
        style={{ "--grid-reels": reels } as CSSProperties}
      >
        {cells.map(({ index, symbol, win }) => (
          <span
            key={index}
            className="studio-theme-cell"
            data-win={win ? "true" : undefined}
          >
            {symbol && <SymbolGlyph symbol={symbol} />}
          </span>
        ))}
      </div>
      <div className="studio-theme-badges">
        <span className="studio-theme-badge">Win 12.50×</span>
        <span className="studio-theme-badge" data-feature="true">
          Free Spins
        </span>
      </div>
    </div>
  );
}

export function ThemeKitPanel({ draft }: { draft: Draft }) {
  const value = useStudioSelector(draft.revision, (revision) => revision.value);
  const pending = useStudioValue(draft.pending);
  const presetsId = useId();
  const colorsId = useId();
  const stylesId = useId();
  const logoId = useId();
  const kit = value.themeKit ?? defaultThemeKit;

  function edit(
    label: string,
    change: (kit: VisualThemeKit) => VisualThemeKit,
  ) {
    draft.edit(label, changeThemeKit(change));
  }

  // Frame, badge, and fit belong to a preset as much as its colors do.
  function customize(label: string, tokens: Partial<VisualThemeKit>) {
    edit(label, (current) => ({
      ...current,
      ...tokens,
      presetId: "custom",
    }));
  }

  function applyPreset(id: (typeof themePresetIds)[number]) {
    edit(`Use ${themePresetLabels[id]} theme`, (current) =>
      id === "custom"
        ? { ...current, presetId: "custom" }
        : {
            ...themePresets[id],
            ...(current.logoAssetId && { logoAssetId: current.logoAssetId }),
          },
    );
  }

  const isSlate =
    JSON.stringify({
      ...withoutLogo(kit),
    }) === JSON.stringify(defaultThemeKit);

  return (
    <div
      className="studio-preview-card studio-theme-panel"
      data-tour="theme-card"
    >
      <div className="studio-symbol-section-title">
        <h2>Visual theme</h2>
        <button
          type="button"
          className="studio-preview-outline"
          disabled={pending || isSlate}
          onClick={() =>
            edit("Reset to Studio Slate", ({ logoAssetId }) => ({
              ...defaultThemeKit,
              ...(logoAssetId && { logoAssetId }),
            }))
          }
        >
          Reset to Studio Slate
        </button>
      </div>
      <ThemePreview value={value} kit={kit} />
      <section aria-labelledby={presetsId}>
        <h3 id={presetsId}>Presets</h3>
        <div className="studio-theme-presets">
          {themePresetIds.map((id) => {
            const { palette } = id === "custom" ? kit : themePresets[id];
            return (
              <button
                key={id}
                type="button"
                className="studio-preview-outline"
                aria-pressed={kit.presetId === id}
                disabled={pending}
                onClick={() => {
                  if (kit.presetId !== id) applyPreset(id);
                }}
              >
                {themePresetLabels[id]}
                <span className="studio-theme-swatches" aria-hidden="true">
                  {paletteKeys.map((key) => (
                    <span key={key} style={{ background: palette[key] }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <section aria-labelledby={colorsId}>
        <h3 id={colorsId}>Colors</h3>
        <div className="studio-theme-colors">
          {paletteKeys.map((key) => (
            <PaletteField
              key={key}
              draft={draft}
              field={key}
              color={kit.palette[key]}
              pending={pending}
            />
          ))}
        </div>
      </section>
      <section aria-labelledby={stylesId}>
        <h3 id={stylesId}>Symbols and badges</h3>
        <Choices
          label="Symbol frame"
          options={symbolFrames}
          value={kit.symbolFrame}
          pending={pending}
          onChange={(symbolFrame) =>
            customize("Change symbol frame", { symbolFrame })
          }
        />
        <Choices
          label="Badge style"
          options={badgeStyles}
          value={kit.badgeStyle}
          pending={pending}
          onChange={(badgeStyle) =>
            customize("Change badge style", { badgeStyle })
          }
        />
        <Choices
          label="Default artwork fit"
          options={artworkFits}
          value={kit.defaultArtworkFit}
          pending={pending}
          onChange={(defaultArtworkFit) =>
            customize("Change default artwork fit", { defaultArtworkFit })
          }
        />
      </section>
      <section aria-labelledby={logoId}>
        <h3 id={logoId}>Game Logo</h3>
        <AssetUpload
          draft={draft}
          label={kit.logoAssetId ? "Replace logo" : "Upload logo"}
          unsavedMessage="Save this game to upload a game logo."
          onUploaded={({ assetId }) =>
            edit("Upload game logo", (current) => ({
              ...current,
              logoAssetId: assetId,
            }))
          }
        />
        {kit.logoAssetId && (
          <button
            type="button"
            className="studio-preview-outline"
            disabled={pending}
            onClick={() => edit("Remove game logo", withoutLogo)}
          >
            Remove logo
          </button>
        )}
      </section>
    </div>
  );
}
