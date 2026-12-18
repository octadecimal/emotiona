import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { LinesSymbol } from "./lines-draft";
import { SymbolGlyph } from "./symbol-glyph";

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
