import { Status } from "@slotbench/ui/status";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  createVisualKitObjectUrls,
  themeKitCssVars,
  type ThemePalette,
  type VerifiedVisualKit,
  type VisualKitSymbol,
} from "@emotiona/consumer";

interface LoadedVisualKit {
  readonly kit: VerifiedVisualKit;
  readonly symbols: ReadonlyMap<string, VisualKitSymbol>;
  readonly urls: ReadonlyMap<string, string>;
}

const VisualKitContext = createContext<LoadedVisualKit | null>(null);
const noUrls: ReadonlyMap<string, string> = new Map();

/** Owns the artwork object URLs of one archive and revokes them when it goes. */
export function VisualKitProvider({
  visualKit,
  children,
}: {
  readonly visualKit: VerifiedVisualKit | undefined;
  readonly children: ReactNode;
}) {
  const [urls, setUrls] = useState(noUrls);
  useEffect(() => {
    if (!visualKit) return;
    const objectUrls = createVisualKitObjectUrls(visualKit);
    setUrls(objectUrls.urls);
    return () => {
      setUrls(noUrls);
      objectUrls.revoke();
    };
  }, [visualKit]);
  const loaded = useMemo(
    () =>
      visualKit
        ? {
            kit: visualKit,
            symbols: new Map(
              visualKit.manifest.symbols.map((symbol) => [symbol.id, symbol]),
            ),
            urls,
          }
        : null,
    [visualKit, urls],
  );
  return <VisualKitContext value={loaded}>{children}</VisualKitContext>;
}

export function useVisualKit() {
  return useContext(VisualKitContext);
}

/** Text color that stays readable on a verified `#rrggbb` background. */
function inkOn(background: string) {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(background.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.18
    ? "var(--color-canvas)"
    : "var(--color-white)";
}

/** Attributes for a themed container. Archives without a kit get none. */
export function useVisualKitStage() {
  const loaded = useVisualKit();
  return useMemo(() => {
    if (!loaded) return {};
    const { themeKit } = loaded.kit.manifest;
    return {
      style: {
        ...themeKitCssVars(themeKit),
        "--kit-cell-ink": inkOn(themeKit.palette.cellBg),
        "--kit-accent-ink": inkOn(themeKit.palette.accentColor),
      } as CSSProperties,
      "data-symbol-frame": themeKit.symbolFrame,
      "data-badge-style": themeKit.badgeStyle,
    };
  }, [loaded]);
}

// Archive artwork, SVG included, only ever renders through <img>, so the
// browser isolates it from the page.
function KitImage({
  url,
  className,
  style,
  fallback = null,
  alt = "",
  caption,
}: {
  readonly url: string;
  readonly className: string;
  readonly style?: CSSProperties;
  readonly fallback?: ReactNode;
  readonly alt?: string;
  readonly caption?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  return (
    <>
      <img
        className={className}
        src={url}
        alt={alt}
        decoding="async"
        style={style}
        onError={() => setFailed(true)}
      />
      {caption}
    </>
  );
}

export function KitLogo() {
  const loaded = useVisualKit();
  const logo = loaded?.kit.manifest.logo;
  const url = logo && loaded.urls.get(logo.assetId);
  return url ? (
    <KitImage key={url} url={url} className="verifier-kit-logo" />
  ) : null;
}

/** One archive file under `assets/`. */
export function KitAssetImage({ assetId }: { readonly assetId: string }) {
  const url = useVisualKit()?.urls.get(assetId);
  return url ? (
    <KitImage
      key={url}
      url={url}
      className="verifier-asset-preview"
      fallback={
        <div role="alert" className="verifier-inline-alert">
          <Status status="failed" />
          <div>
            <strong>No picture</strong>
            <p>This browser could not display the image.</p>
          </div>
        </div>
      }
    />
  ) : null;
}

/** An archive symbol shows its artwork or its name. */
export function SymbolArt({
  symbolId,
  showCaption = false,
}: {
  readonly symbolId: string;
  readonly showCaption?: boolean;
}) {
  const loaded = useVisualKit();
  const symbol = loaded?.symbols.get(symbolId);
  const artwork = symbol?.artwork;
  const text = symbol?.name ?? symbolId;
  const label = (
    <span
      className="verifier-cell-symbol"
      style={symbol?.color ? { color: symbol.color } : undefined}
    >
      {text}
    </span>
  );
  const url = artwork && loaded?.urls.get(artwork.assetId);
  if (!loaded || !url) return label;
  return (
    <KitImage
      key={url}
      url={url}
      className="verifier-symbol-art"
      alt={text}
      caption={
        showCaption && (
          <span className="verifier-cell-id" aria-hidden="true">
            {text}
          </span>
        )
      }
      style={{
        objectFit:
          artwork.fit ?? loaded.kit.manifest.themeKit.defaultArtworkFit,
      }}
      fallback={label}
    />
  );
}

const paletteLabels: readonly (readonly [keyof ThemePalette, string])[] = [
  ["cabinetBg", "Cabinet background"],
  ["cabinetBorder", "Cabinet border"],
  ["reelBg", "Reel background"],
  ["cellBg", "Cell background"],
  ["cellBorder", "Cell border"],
  ["accentColor", "Accent"],
  ["winGlowColor", "Win glow"],
  ["featureAccentColor", "Feature accent"],
];

export function VisualKitCard() {
  const loaded = useVisualKit();
  const stage = useVisualKitStage();
  if (!loaded) return null;
  const { symbols, themeKit } = loaded.kit.manifest;
  return (
    <section className="verifier-kit-card" aria-labelledby="verifier-kit-title">
      <h3 className="ui-heading" id="verifier-kit-title">
        Visual kit
      </h3>
      <p className="ui-label">
        {themeKit.presetId} theme · {themeKit.symbolFrame} frames ·{" "}
        {themeKit.badgeStyle} badges
      </p>
      <div className="verifier-kit-stage" {...stage}>
        <KitLogo />
        <ul aria-label="Symbol artwork">
          {symbols.map(({ id }) => (
            <li key={id}>
              <SymbolArt symbolId={id} showCaption />
            </li>
          ))}
        </ul>
      </div>
      <h4 className="ui-eyebrow">Palette</h4>
      <ul className="verifier-kit-palette" aria-label="Theme palette">
        {paletteLabels.map(([key, label]) => (
          <li key={key}>
            <i
              aria-hidden="true"
              style={{ background: themeKit.palette[key] }}
            />
            <span>{label}</span>
            <code>{themeKit.palette[key]}</code>
          </li>
        ))}
      </ul>
    </section>
  );
}
