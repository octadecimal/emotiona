import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createStudioDraft } from "../model/draft";
import { StudioSavedGameIdProvider } from "./saved-game-id";
import { decodeLinesDraft } from "../model/lines-draft";
import type { LinesSymbol } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import {
  GameLogo,
  SymbolAssetResolverContext,
  SymbolGlyph,
  SymbolThemeScope,
} from "./symbol-glyph";
import { themePresets } from "../model/theme-kit";

function makeSymbol(icon: string, color = "#68e5ca"): LinesSymbol {
  return {
    id: `sym-${icon}`,
    name: `Symbol ${icon}`,
    icon,
    color,
    tier: "Medium",
    groups: [],
    enabled: true,
    weight: { value: 10, policy: "Auto", min: 1, max: 100 },
    clustering: { value: 0, policy: "Auto", min: 0, max: 100 },
  };
}

describe("SymbolGlyph", () => {
  it("renders inline SVG art for built-in vector symbols", () => {
    for (const icon of ["🍒", "🍋", "🔔", "⭐", "💎", "7️⃣"]) {
      const { container, unmount } = render(
        <SymbolGlyph symbol={makeSymbol(icon, "#55c5eb")} />,
      );
      const glyph = container.querySelector(".studio-symbol-glyph");
      expect(glyph).toHaveClass("studio-symbol-glyph-art");
      expect(glyph).toHaveAttribute("aria-hidden", "true");
      expect(glyph).toHaveStyle("--symbol-ink: #55c5eb");
      const svg = glyph?.querySelector("svg");
      expect(svg).toHaveAttribute("viewBox", "0 0 48 48");
      expect(svg?.children.length).toBeGreaterThan(0);
      unmount();
    }
  });

  it("falls back to plain text or emoji when no vector icon exists", () => {
    const { container } = render(
      <SymbolGlyph symbol={makeSymbol("🦊", "#ffbc78")} />,
    );
    const glyph = container.querySelector(".studio-symbol-glyph");
    expect(glyph).not.toBeNull();
    expect(glyph).not.toHaveClass("studio-symbol-glyph-art");
    expect(glyph).toHaveAttribute("aria-hidden", "true");
    expect(glyph).toHaveStyle("--symbol-ink: #ffbc78");
    expect(glyph?.querySelector("svg")).toBeNull();
    expect(glyph).toHaveTextContent("🦊");
  });
});

describe("SymbolGlyph custom artwork", () => {
  const GAME = "11111111-1111-4111-8111-111111111111";
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  const withArt = (assetId = A, fit?: "contain" | "cover"): LinesSymbol => ({
    ...makeSymbol("🍒"),
    artwork: {
      assetId,
      mimeType: "image/svg+xml",
      width: 64,
      height: 64,
      ...(fit && { fit }),
    },
  });
  const inGame = (symbol: LinesSymbol) => (
    <StudioSavedGameIdProvider gameId={GAME}>
      <SymbolGlyph symbol={symbol} />
    </StudioSavedGameIdProvider>
  );

  it("renders an uploaded SVG only as an isolated image", () => {
    const { container } = render(inGame(withArt(A, "cover")));
    const image = container.querySelector("img");
    expect(image).toHaveAttribute("src", `/api/games/${GAME}/assets/${A}`);
    expect(image).toHaveAttribute("alt", "");
    expect(image).toHaveAttribute("loading", "lazy");
    expect(image).toHaveAttribute("decoding", "async");
    expect(image).toHaveClass("studio-symbol-art-img");
    expect(image).toHaveStyle("object-fit: cover");
    expect(image?.parentElement).toHaveClass("studio-symbol-glyph-custom");
    expect(container.querySelector("svg, object, embed, iframe")).toBeNull();
  });

  it("falls back on a load error and retries when the artwork changes", () => {
    const { container, rerender } = render(inGame(withArt(A)));
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(
      container.querySelector(".studio-symbol-glyph-art svg"),
    ).not.toBeNull();

    rerender(inGame(withArt(B)));
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      `/api/games/${GAME}/assets/${B}`,
    );
  });

  it("uses the built-in glyph without a saved game", () => {
    const { container } = render(<SymbolGlyph symbol={withArt()} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("lets a host resolve artwork itself", () => {
    const { container, rerender } = render(
      <SymbolAssetResolverContext value={(id) => `blob:${id}`}>
        {inGame(withArt())}
      </SymbolAssetResolverContext>,
    );
    expect(container.querySelector("img")).toHaveAttribute("src", `blob:${A}`);
    rerender(
      <SymbolAssetResolverContext value={() => undefined}>
        {inGame(withArt())}
      </SymbolAssetResolverContext>,
    );
    expect(container.querySelector("img")).toBeNull();
  });

  it("follows the draft's symbol frame and default fit", () => {
    const draft = createStudioDraft(
      decodeLinesDraft(orchardLines),
      decodeLinesDraft,
      "base",
    );
    const { container } = render(
      <SymbolThemeScope draft={draft}>
        {inGame(withArt(A))}
        {inGame(withArt(B, "contain"))}
      </SymbolThemeScope>,
    );
    const glyphs = () => [
      ...container.querySelectorAll(".studio-symbol-glyph-custom"),
    ];
    expect(glyphs()[0]).not.toHaveAttribute("data-symbol-frame");
    expect(glyphs()[0]?.firstChild).toHaveStyle("object-fit: contain");

    act(() =>
      draft.edit("Theme", (value) => ({
        ...value,
        themeKit: {
          ...themePresets["arctic-crystal"],
          presetId: "custom",
          defaultArtworkFit: "cover",
        },
      })),
    );
    expect(glyphs()[0]).toHaveAttribute("data-symbol-frame", "pill");
    expect(glyphs()[0]?.firstChild).toHaveStyle("object-fit: cover");
    expect(glyphs()[1]?.firstChild).toHaveStyle("object-fit: contain");
  });

  it("hides a logo that cannot load", () => {
    const { container } = render(
      <StudioSavedGameIdProvider gameId={GAME}>
        <GameLogo assetId={B} />
      </StudioSavedGameIdProvider>,
    );
    const logo = container.querySelector("img")!;
    expect(logo).toHaveAttribute("src", `/api/games/${GAME}/assets/${B}`);
    fireEvent.error(logo);
    expect(container.querySelector("img")).toBeNull();
  });
});
