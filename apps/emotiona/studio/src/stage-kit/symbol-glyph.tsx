import { createContext, useContext, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { symbolVectors } from "../showcase/symbol-vectors";
import { gameAssetUrl } from "./asset-client";
import { useStudioSelector } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import { useStudioSavedGameId } from "./saved-game-id";
import type { LinesDraft, LinesSymbol } from "../model/lines-draft";
import type {
  SymbolArtworkFit,
  SymbolArtworkRef,
  SymbolFrameStyle,
} from "../model/theme-kit";

type GlyphSymbol = Pick<LinesSymbol, "color" | "icon" | "artwork">;

export type SymbolAssetResolver = (assetId: string) => string | undefined;

/** Overrides where artwork loads from. By default it is the open saved game. */
export const SymbolAssetResolverContext =
  createContext<SymbolAssetResolver | null>(null);

/** The frame and default fit of the symbols below it. */
export const SymbolThemeContext = createContext<{
  readonly frame: SymbolFrameStyle | undefined;
  readonly fit: SymbolArtworkFit;
}>({ frame: undefined, fit: "contain" });

/** Gives every symbol below it the draft's frame and default artwork fit. */
export function SymbolThemeScope({
  draft,
  children,
}: {
  draft: StudioDraft<LinesDraft>;
  children: ReactNode;
}) {
  const frame = useStudioSelector(
    draft.revision,
    ({ value }) => value.themeKit?.symbolFrame,
  );
  const fit = useStudioSelector(
    draft.revision,
    ({ value }) => value.themeKit?.defaultArtworkFit ?? "contain",
  );
  const theme = useMemo(() => ({ frame, fit }), [frame, fit]);
  return <SymbolThemeContext value={theme}>{children}</SymbolThemeContext>;
}

export function useSymbolAssetUrl(assetId: string): string | undefined {
  const resolve = useContext(SymbolAssetResolverContext);
  const gameId = useStudioSavedGameId();
  if (resolve) return resolve(assetId);
  return gameId === undefined ? undefined : gameAssetUrl(gameId, assetId);
}

function BuiltInGlyph({ symbol }: { symbol: GlyphSymbol }) {
  const vector = symbolVectors[symbol.icon];
  if (vector) {
    return (
      <span
        className="studio-symbol-glyph studio-symbol-glyph-art"
        style={{ "--symbol-ink": symbol.color } as CSSProperties}
        aria-hidden="true"
      >
        <svg viewBox="0 0 48 48">{vector}</svg>
      </span>
    );
  }
  return (
    <span
      className="studio-symbol-glyph"
      style={{ "--symbol-ink": symbol.color } as CSSProperties}
      aria-hidden="true"
    >
      {symbol.icon}
    </span>
  );
}

// Uploaded artwork, SVG included, only ever renders through <img>, so the
// browser isolates it from the page.
function CustomGlyph({
  symbol,
  artwork,
  url,
}: {
  symbol: GlyphSymbol;
  artwork: SymbolArtworkRef;
  url: string;
}) {
  const theme = useContext(SymbolThemeContext);
  const [failed, setFailed] = useState(false);
  if (failed) return <BuiltInGlyph symbol={symbol} />;
  return (
    <span
      className="studio-symbol-glyph studio-symbol-glyph-custom"
      style={{ "--symbol-ink": symbol.color } as CSSProperties}
      data-symbol-frame={theme.frame}
      aria-hidden="true"
    >
      <img
        className="studio-symbol-art-img"
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        style={{ objectFit: artwork.fit ?? theme.fit }}
        onError={() => setFailed(true)}
      />
    </span>
  );
}

function ArtworkGlyph({
  symbol,
  artwork,
}: {
  symbol: GlyphSymbol;
  artwork: SymbolArtworkRef;
}) {
  const url = useSymbolAssetUrl(artwork.assetId);
  if (!url) return <BuiltInGlyph symbol={symbol} />;
  // The key clears a load failure when the artwork changes.
  return <CustomGlyph key={url} symbol={symbol} artwork={artwork} url={url} />;
}

export function SymbolGlyph({ symbol }: { symbol: GlyphSymbol }) {
  return symbol.artwork ? (
    <ArtworkGlyph symbol={symbol} artwork={symbol.artwork} />
  ) : (
    <BuiltInGlyph symbol={symbol} />
  );
}

function LogoImage({ url, className }: { url: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      className={className}
      src={url}
      alt=""
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export function GameLogo({
  assetId,
  className = "studio-game-logo",
}: {
  assetId: string;
  className?: string;
}) {
  const url = useSymbolAssetUrl(assetId);
  return url ? <LogoImage key={url} url={url} className={className} /> : null;
}
