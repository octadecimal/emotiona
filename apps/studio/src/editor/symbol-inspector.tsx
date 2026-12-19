import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useStudioValue } from "../model/draft";
import {
  changeSymbolParticipation,
  clusteringRange,
  decodeSymbol,
  draftDimensions,
  fitPolicies,
  symbolReferences,
  tiers,
  weightRange,
} from "../model/lines-draft";
import type {
  LinesDraft,
  LinesSymbol,
  SymbolSetting,
} from "../model/lines-draft";
import { gameView } from "../model/lines-game-view";
import { payKey } from "../model/paytable-model";
import { findOnReel, reelViewing } from "../model/reel-viewing";
import type { EditorProps } from "../model/registry";
import { SymbolGlyph } from "../stage-kit/symbol-glyph";
import { useSelectedSymbol } from "./symbols-library";
import { AssetUpload } from "./asset-upload";
import type { GameAsset } from "../stage-kit/asset-client";
import {
  assetFormatLabels,
  artworkFits,
  withoutArtwork,
} from "../model/theme-kit";
import type { SymbolArtworkRef } from "../model/theme-kit";

type Draft = EditorProps<LinesDraft>["draft"];

function FitFields({
  name,
  label,
  setting,
  range,
}: {
  name: "weight" | "clustering";
  label: string;
  setting: SymbolSetting;
  range: typeof weightRange;
}) {
  const [policy, setPolicy] = useState<string>(setting.policy);
  return (
    <fieldset className="studio-symbol-fit">
      <legend>{label}</legend>
      <div className="studio-symbol-fit-inputs">
        <label>
          Value
          <input
            name={name}
            aria-label={label}
            type="number"
            required
            {...range}
            step={1}
            defaultValue={setting.value}
          />
        </label>
        <label>
          Fit permission
          <select
            name={`${name}Policy`}
            aria-label={`${label} fit permission`}
            value={policy}
            onChange={(event) => setPolicy(event.currentTarget.value)}
          >
            {fitPolicies.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
      </div>
      {policy === "Bounded" && (
        <div className="studio-symbol-fit-inputs">
          <label>
            Minimum
            <input
              name={`${name}Min`}
              aria-label={`${label} minimum`}
              type="number"
              required
              {...range}
              step={1}
              defaultValue={setting.min}
            />
          </label>
          <label>
            Maximum
            <input
              name={`${name}Max`}
              aria-label={`${label} maximum`}
              type="number"
              required
              {...range}
              step={1}
              defaultValue={setting.max}
            />
          </label>
        </div>
      )}
    </fieldset>
  );
}

function readSetting(form: FormData, name: string, previous: SymbolSetting) {
  const minimum = form.get(`${name}Min`);
  const maximum = form.get(`${name}Max`);
  return {
    value: Number(form.get(name)),
    policy: form.get(`${name}Policy`),
    min: minimum === null ? previous.min : Number(minimum),
    max: maximum === null ? previous.max : Number(maximum),
  };
}

function SymbolFields({
  draft,
  symbol,
  onReset,
}: {
  draft: Draft;
  symbol: LinesSymbol;
  onReset: () => void;
}) {
  const pending = useStudioValue(draft.pending);
  const [error, setError] = useState("");

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const groupText = form.get("groups");
    const groups =
      typeof groupText === "string"
        ? groupText
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean)
        : [];
    const updated = {
      ...symbol,
      name: form.get("name"),
      icon: form.get("icon"),
      color: form.get("color"),
      tier: form.get("tier"),
      groups,
      weight: readSetting(form, "weight", symbol.weight),
      clustering: readSetting(form, "clustering", symbol.clustering),
    };
    try {
      const decoded = decodeSymbol(updated);
      if (JSON.stringify(decoded) === JSON.stringify(symbol)) {
        event.currentTarget.reset();
      } else {
        draft.edit(`Edit ${symbol.name}`, (value) => ({
          ...value,
          symbols: value.symbols.map((item) =>
            item.id === symbol.id ? decoded : item,
          ),
        }));
      }
      draft.setPending(false);
      setError("");
    } catch (error) {
      if (error instanceof Error) setError(error.message);
      else throw error;
    }
  }

  return (
    <form
      className="studio-symbol-form"
      onSubmit={apply}
      onChange={() => draft.setPending(true, "game", onReset)}
    >
      <label>
        Name
        <input name="name" maxLength={48} defaultValue={symbol.name} required />
      </label>
      <div className="studio-symbol-fit-inputs">
        <label>
          Icon or text
          <input
            name="icon"
            maxLength={12}
            defaultValue={symbol.icon}
            required
          />
        </label>
        <label>
          Color
          <input name="color" type="color" defaultValue={symbol.color} />
        </label>
      </div>
      <label>
        Tier
        <select name="tier" defaultValue={symbol.tier}>
          {tiers.map((tier) => (
            <option key={tier}>{tier}</option>
          ))}
        </select>
      </label>
      <label>
        Groups
        <input
          name="groups"
          defaultValue={symbol.groups.join(", ")}
          maxLength={542}
          aria-describedby="studio-symbol-group-hint"
        />
      </label>
      <small id="studio-symbol-group-hint">
        Separate group names with commas. Symbols can share groups.
      </small>
      <FitFields
        name="weight"
        label="Rarity weight"
        setting={symbol.weight}
        range={weightRange}
      />
      <FitFields
        name="clustering"
        label="Clustering (%)"
        setting={symbol.clustering}
        range={clusteringRange}
      />
      {error && <p role="alert">{error}</p>}
      <div className="studio-preview-actions">
        <button
          type="submit"
          className="studio-symbol-primary"
          disabled={!pending}
        >
          Apply changes
        </button>
        <button type="button" disabled={!pending} onClick={onReset}>
          Reset
        </button>
      </div>
    </form>
  );
}

function ReferenceImpact({
  value,
  symbol,
  draft,
}: {
  value: LinesDraft;
  symbol: LinesSymbol;
  draft: Draft;
}) {
  const { awards, stopCount } = symbolReferences(value, symbol.id);
  const hasReferences = stopCount > 0 || awards.length > 0;
  const pending = useStudioValue(draft.pending);
  const [action, setAction] = useState<"disable" | "delete" | null>(null);
  const [replacement, setReplacement] = useState("");
  const [error, setError] = useState("");
  const alternatives = value.symbols.filter(
    ({ id, enabled }) => enabled && id !== symbol.id,
  );
  const target = alternatives.find(({ id }) => id === replacement);
  const targetAwards = new Set(
    symbolReferences(value, replacement).awards.map(({ count }) => count),
  );
  const retained = awards
    .filter(({ count }) => targetAwards.has(count))
    .map(({ count }) => count);

  function change() {
    if (!action) return;
    try {
      draft.edit(
        `${action === "delete" ? "Delete" : "Disable"} ${symbol.name}`,
        (current) =>
          changeSymbolParticipation(current, symbol.id, action, replacement),
      );
    } catch (error) {
      if (error instanceof Error) setError(error.message);
      else throw error;
    }
  }

  return (
    <section className="studio-symbol-impact" aria-label="Reference impact">
      <h4>Reference impact</h4>
      <p>
        {stopCount}{" "}
        {value.source === "independent" ? "stored cyclic stops" : "reel stops"}{" "}
        · {awards.length} awards · {symbol.groups.length} groups
      </p>
      {action ? (
        <div className="studio-symbol-form">
          {hasReferences && (
            <>
              <label>
                Replacement symbol
                <select
                  value={replacement}
                  onChange={(event) => {
                    setReplacement(event.currentTarget.value);
                    setError("");
                  }}
                >
                  <option value="">Choose a symbol</option>
                  {alternatives.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {target ? (
                <p>
                  Stops and unmatched awards move to {target.name}.
                  {retained.length > 0 &&
                    ` ${target.name} keeps its existing awards for ${retained.join(", ")} matches.`}
                </p>
              ) : (
                <p>
                  Choose an enabled replacement to avoid leaving orphaned
                  references.
                </p>
              )}
            </>
          )}
          {action === "delete" && (
            <p>Deleting {symbol.name} also removes its group memberships.</p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="studio-preview-actions">
            <button
              type="button"
              disabled={pending || (hasReferences && !target)}
              onClick={change}
            >
              {hasReferences ? "Remap and " : ""}
              {action === "delete" ? "delete" : "disable"} {symbol.name}
            </button>
            <button
              type="button"
              onClick={() => {
                setAction(null);
                setError("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="studio-preview-actions">
          {symbol.enabled ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => setAction("disable")}
            >
              Disable
            </button>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                draft.edit(`Enable ${symbol.name}`, (current) => ({
                  ...current,
                  symbols: current.symbols.map((item) =>
                    item.id === symbol.id ? { ...item, enabled: true } : item,
                  ),
                }))
              }
            >
              Enable
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => setAction("delete")}
          >
            Delete symbol
          </button>
        </div>
      )}
    </section>
  );
}

function InspectorFields({
  draft,
  symbol,
  value,
}: {
  draft: Draft;
  symbol: LinesSymbol;
  value: LinesDraft;
}) {
  const [reset, setReset] = useState(0);
  return (
    <>
      <SymbolFields
        key={reset}
        draft={draft}
        symbol={symbol}
        onReset={() => {
          draft.setPending(false);
          setReset((current) => current + 1);
        }}
      />
      <ReferenceImpact value={value} symbol={symbol} draft={draft} />
    </>
  );
}

function SymbolSlider({
  label,
  field,
  symbol,
  setting,
  range,
  unit,
  meta,
  pending,
  draft,
}: {
  label: "Weight" | "Clustering";
  field: "weight" | "clustering";
  symbol: LinesSymbol;
  setting: SymbolSetting;
  range: typeof weightRange;
  unit: "" | "%";
  meta: string;
  pending: boolean;
  draft: Draft;
}) {
  const sliderId = useId();
  const editRef = useRef<ReturnType<Draft["beginEdit"]> | null>(null);
  const slideRef = useRef<{ pointerId: number } | null>(null);

  useEffect(() => {
    return () => {
      editRef.current?.commit();
      editRef.current = null;
    };
  }, []);

  function finish(cancel = false) {
    if (cancel) editRef.current?.cancel();
    else editRef.current?.commit();
    editRef.current = null;
  }

  function completeSlide(pointerId: number, canceled: boolean) {
    if (slideRef.current?.pointerId !== pointerId) return;
    slideRef.current = null;
    finish(canceled);
  }

  function updateValue(nextValue: number) {
    if (draft.pending.get()) return;
    if (!editRef.current?.active()) {
      editRef.current = draft.beginEdit(`Adjust ${symbol.name} ${field}`);
    }
    editRef.current.update((current) => {
      const target = current.symbols.find((item) => item.id === symbol.id);
      if (
        target &&
        target[field].value === nextValue &&
        target[field].policy === "Locked"
      ) {
        return current;
      }
      return {
        ...current,
        symbols: current.symbols.map((item) =>
          item.id === symbol.id
            ? {
                ...item,
                [field]: {
                  ...item[field],
                  value: nextValue,
                  policy: "Locked",
                },
              }
            : item,
        ),
      };
    });
  }

  const locked = setting.policy === "Locked";
  const nextPolicy = locked ? "Auto" : "Locked";
  const pillText =
    setting.policy === "Locked"
      ? "◆ Locked"
      : setting.policy === "Auto"
        ? "Auto"
        : setting.policy === "Bounded"
          ? "↔ Bounded"
          : "★ Preferred";
  const pillClass =
    setting.policy === "Locked"
      ? "studio-symbol-pill studio-symbol-pill-locked"
      : setting.policy === "Auto"
        ? "studio-preview-soft studio-symbol-pill"
        : "studio-preview-outline studio-symbol-pill";

  return (
    <div className="studio-symbol-slider">
      <div className="studio-symbol-slider-head">
        <label htmlFor={sliderId}>{label}</label>
        <span className="studio-symbol-readout">
          {setting.value}
          {unit}
        </span>
      </div>
      <input
        id={sliderId}
        type="range"
        data-tour={
          field === "weight"
            ? "symbol-weight-slider"
            : "symbol-clustering-slider"
        }
        min={range.min}
        max={range.max}
        step={1}
        value={setting.value}
        disabled={pending}
        onPointerDown={(event) => {
          if (event.button !== 0 || slideRef.current || pending) return;
          finish();
          slideRef.current = { pointerId: event.pointerId };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerUp={(event) => completeSlide(event.pointerId, false)}
        onPointerCancel={(event) => completeSlide(event.pointerId, true)}
        onLostPointerCapture={(event) => completeSlide(event.pointerId, true)}
        onBlur={() => {
          if (!slideRef.current) finish();
        }}
        onChange={(event) => {
          updateValue(Number(event.currentTarget.value));
          if (!slideRef.current) finish();
        }}
      />
      <div className="studio-symbol-slider-meta">
        <small>{meta}</small>
        <button
          type="button"
          className={pillClass}
          aria-label={`${label}: ${pillText}`}
          aria-pressed={locked}
          disabled={pending}
          onClick={() => {
            if (draft.pending.get()) return;
            finish();
            draft.edit(
              `${nextPolicy === "Locked" ? "Lock" : "Unlock"} ${symbol.name} ${field}`,
              (current) => ({
                ...current,
                symbols: current.symbols.map((item) =>
                  item.id === symbol.id
                    ? {
                        ...item,
                        [field]: {
                          ...item[field],
                          policy: nextPolicy,
                        },
                      }
                    : item,
                ),
              }),
            );
          }}
        >
          {pillText}
        </button>
      </div>
    </div>
  );
}

function SymbolArtworkCard({
  draft,
  symbol,
  defaultFit,
}: {
  draft: Draft;
  symbol: LinesSymbol;
  defaultFit: NonNullable<SymbolArtworkRef["fit"]>;
}) {
  const pending = useStudioValue(draft.pending);
  const headingId = useId();
  const { artwork } = symbol;
  const fit = artwork?.fit ?? defaultFit;

  function edit(label: string, change: (symbol: LinesSymbol) => LinesSymbol) {
    draft.edit(label, (current) => ({
      ...current,
      symbols: current.symbols.map((item) =>
        item.id === symbol.id ? change(item) : item,
      ),
    }));
  }

  function attach({ assetId, mimeType, width, height }: GameAsset) {
    edit(`Upload ${symbol.name} artwork`, (item) => ({
      ...item,
      artwork: {
        assetId,
        mimeType,
        width,
        height,
        ...(item.artwork?.fit && { fit: item.artwork.fit }),
      },
    }));
  }

  return (
    <section
      className="studio-symbol-artwork studio-preview-line"
      aria-labelledby={headingId}
    >
      <h4 id={headingId}>Custom Artwork</h4>
      {artwork && (
        <>
          <div className="studio-symbol-artwork-current">
            <SymbolGlyph symbol={symbol} />
            <small>
              {assetFormatLabels[artwork.mimeType]} · {artwork.width} ×{" "}
              {artwork.height} px
            </small>
          </div>
          <div
            className="studio-theme-choices"
            role="group"
            aria-label="Artwork fit"
          >
            {artworkFits.map((option) => (
              <button
                key={option}
                type="button"
                className="studio-preview-outline"
                aria-pressed={fit === option}
                disabled={pending}
                onClick={() => {
                  if (artwork.fit === option) return;
                  edit(`Set ${symbol.name} artwork fit`, (item) =>
                    item.artwork
                      ? { ...item, artwork: { ...item.artwork, fit: option } }
                      : item,
                  );
                }}
              >
                {option === "contain" ? "Contain" : "Cover"}
              </button>
            ))}
          </div>
        </>
      )}
      <AssetUpload
        draft={draft}
        label={artwork ? "Replace artwork" : "Upload artwork"}
        unsavedMessage="Save this game to upload custom symbol artwork."
        onUploaded={attach}
      />
      {artwork && (
        <button
          type="button"
          className="studio-preview-outline"
          disabled={pending}
          onClick={() => edit(`Remove ${symbol.name} artwork`, withoutArtwork)}
        >
          Remove artwork
        </button>
      )}
    </section>
  );
}

function SymbolDetailsBody({
  draft,
  revisionId,
  value,
  symbol,
  openStage,
}: {
  draft: Draft;
  revisionId: number;
  value: LinesDraft;
  symbol: LinesSymbol;
  openStage: EditorProps<LinesDraft>["openStage"];
}) {
  const pending = useStudioValue(draft.pending);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const totalEnabledWeight = value.symbols
    .filter(({ enabled }) => enabled)
    .reduce((sum, { weight }) => sum + weight.value, 0);
  const targetShare =
    totalEnabledWeight > 0
      ? ((100 * symbol.weight.value) / totalEnabledWeight).toFixed(1)
      : "0.0";
  const dimensions = draftDimensions(value);
  const maxMatches = dimensions.reels;
  const topMatch = value.awards.find(
    ({ symbolId, count }) => symbolId === symbol.id && count === maxMatches,
  );

  function findOnReels() {
    if (draft.pending.get()) return;
    reelViewing(draft).tool.set(null);
    draft.select(
      findOnReel(draft, symbol.id) ?? { kind: "symbol", id: symbol.id },
    );
    gameView(draft).set("Reels");
    openStage("game");
  }

  function editAwards() {
    if (draft.pending.get()) return;
    const symbolAwards = value.awards.filter(
      ({ symbolId }) => symbolId === symbol.id,
    );
    const targetAward =
      symbolAwards.find(({ count }) => count === maxMatches) ??
      symbolAwards.reduce<(typeof symbolAwards)[number] | undefined>(
        (best, item) => (!best || item.count > best.count ? item : best),
        undefined,
      );
    reelViewing(draft).tool.set(null);
    draft.select(
      targetAward
        ? {
            kind: "paytable",
            id: payKey({ symbolId: symbol.id, count: targetAward.count }),
          }
        : { kind: "symbol", id: symbol.id },
    );
    gameView(draft).set("Paytable");
    openStage("game");
  }

  return (
    <div className="studio-symbol-inspector">
      <div className="studio-symbol-key">
        <SymbolGlyph symbol={symbol} />
        <div>
          <h3>{symbol.name}</h3>
          <small>
            {symbol.tier} · {symbol.enabled ? "Enabled" : "Disabled"}
          </small>
        </div>
      </div>
      <div data-tour="symbol-inspector-sliders">
        <SymbolSlider
          label="Weight"
          field="weight"
          symbol={symbol}
          setting={symbol.weight}
          range={weightRange}
          unit=""
          meta={
            symbol.enabled
              ? `${targetShare}% target share`
              : "Disabled on reels"
          }
          pending={pending}
          draft={draft}
        />
        <SymbolSlider
          label="Clustering"
          field="clustering"
          symbol={symbol}
          setting={symbol.clustering}
          range={clusteringRange}
          unit="%"
          meta="Prefer adjacent stops"
          pending={pending}
          draft={draft}
        />
      </div>
      <div className="studio-preview-line studio-symbol-actions">
        <div className="studio-symbol-award-row">
          <span>{maxMatches === 1 ? "1 match" : `${maxMatches} matches`}</span>
          <strong>{topMatch ? `${topMatch.multiplier}×` : "—"}</strong>
        </div>
        <button
          type="button"
          className="studio-preview-primary studio-preview-full"
          disabled={pending}
          onClick={findOnReels}
        >
          Find on reels →
        </button>
        <button
          type="button"
          className="studio-preview-outline studio-preview-full"
          disabled={pending}
          onClick={editAwards}
        >
          Edit awards
        </button>
      </div>
      <p className="studio-symbol-note">
        Adjusting a slider locks that setting for future fits.
      </p>
      <SymbolArtworkCard
        draft={draft}
        symbol={symbol}
        defaultFit={value.themeKit?.defaultArtworkFit ?? "contain"}
      />
      <details
        className="studio-symbol-settings"
        open={settingsOpen}
        onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
      >
        <summary>Symbol settings</summary>
        <div className="studio-symbol-settings-body">
          <InspectorFields
            key={`${symbol.id}:${revisionId}`}
            symbol={symbol}
            value={value}
            draft={draft}
          />
        </div>
      </details>
    </div>
  );
}

export function SymbolDetails({ draft, openStage }: EditorProps<LinesDraft>) {
  const symbol = useSelectedSymbol(draft);
  const { id, value } = useStudioValue(draft.revision);
  if (!symbol) return <p>Select a symbol to inspect it.</p>;
  return (
    <SymbolDetailsBody
      key={symbol.id}
      draft={draft}
      revisionId={id}
      value={value}
      symbol={symbol}
      openStage={openStage}
    />
  );
}

export const SymbolInspector = SymbolDetails;
