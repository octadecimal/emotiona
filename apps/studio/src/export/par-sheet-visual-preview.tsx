import { useCallback, useMemo } from "react";
import {
  GameLogo,
  SymbolAssetResolverContext,
  SymbolGlyph,
  SymbolThemeContext,
} from "../stage-kit/symbol-glyph";
import {
  paletteKeys,
  themeKitStage,
  themePresetLabels,
} from "../model/theme-kit";
import { paletteLabels } from "../model/theme-kit";
import { parSheetAssetUri } from "./par-sheet-visuals";
import type {
  ParSheetSymbolVisual,
  ParSheetVisuals,
} from "./par-sheet-visuals";

function VisualSymbol({
  symbol: { name, color, icon, id, assetId, fit },
  visuals: { assets, themeKit },
}: {
  readonly symbol: ParSheetSymbolVisual;
  readonly visuals: ParSheetVisuals;
}) {
  const asset = assetId === undefined ? undefined : assets[assetId];
  return (
    <li>
      <SymbolGlyph
        symbol={{
          icon: icon ?? id,
          color: color ?? themeKit.palette.accentColor,
          ...(assetId !== undefined &&
            asset && {
              artwork: {
                assetId,
                mimeType: asset.mimeType,
                width: asset.width,
                height: asset.height,
                fit: fit ?? themeKit.defaultArtworkFit,
              },
            }),
        }}
      />
      <span>{name}</span>
    </li>
  );
}

function VisualKit({ visuals }: { readonly visuals: ParSheetVisuals }) {
  const { assets, logoAssetId, symbols, themeKit } = visuals;
  // Artwork comes from the sheet itself, not from the open saved game.
  const resolve = useCallback(
    (assetId: string) => {
      const asset = assets[assetId];
      return asset && parSheetAssetUri(asset);
    },
    [assets],
  );
  // Likewise the frame and default fit: a frozen run keeps its own.
  const symbolTheme = useMemo(
    () => ({
      frame: themeKit.symbolFrame,
      fit: themeKit.defaultArtworkFit,
    }),
    [themeKit],
  );
  return (
    <SymbolAssetResolverContext value={resolve}>
      <SymbolThemeContext value={symbolTheme}>
        <div className="studio-par-visual-stage" {...themeKitStage(themeKit)}>
          {logoAssetId !== undefined && <GameLogo assetId={logoAssetId} />}
          <ul aria-label="Symbol artwork" className="studio-par-visual-symbols">
            {symbols.map((symbol) => (
              <VisualSymbol key={symbol.id} symbol={symbol} visuals={visuals} />
            ))}
          </ul>
        </div>
        <p className="studio-export-hint">
          {themePresetLabels[themeKit.presetId]} theme · {themeKit.symbolFrame}{" "}
          symbol frames · {themeKit.badgeStyle} badges
        </p>
        <ul aria-label="Theme palette" className="studio-par-swatches">
          {paletteKeys.map((key) => (
            <li key={key}>
              <i
                aria-hidden="true"
                style={{ background: themeKit.palette[key] }}
              />
              <span>{paletteLabels[key]}</span>
              <code>{themeKit.palette[key]}</code>
            </li>
          ))}
        </ul>
      </SymbolThemeContext>
    </SymbolAssetResolverContext>
  );
}

export function VisualKitPreview({
  visuals,
}: {
  readonly visuals: ParSheetVisuals | undefined;
}) {
  return (
    <section
      className="studio-par-subcard studio-par-visuals"
      aria-labelledby="par-visuals-title"
    >
      <h4 id="par-visuals-title">Visual theme &amp; artwork</h4>
      {visuals ? (
        <VisualKit visuals={visuals} />
      ) : (
        <p className="studio-export-hint">
          There is no visual kit to include. This run is not linked to a saved
          game with a theme or artwork.
        </p>
      )}
    </section>
  );
}
