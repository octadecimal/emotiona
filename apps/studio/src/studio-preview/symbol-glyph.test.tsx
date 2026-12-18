import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinesSymbol } from "./lines-draft";
import { SymbolGlyph, WelcomeReels } from "./symbol-glyph";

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

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
});

describe("WelcomeReels", () => {
  it("replays the winning symbol animation on a random 5-8s loop", () => {
    vi.useFakeTimers();
    const randomSpy = vi
      .spyOn(Math, "random")
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(1);

    const { container } = render(<WelcomeReels />);
    const initialWinSvgs = Array.from(container.querySelectorAll(".win svg"));
    const initialOtherSvgs = Array.from(
      container.querySelectorAll("span:not(.win) svg"),
    );

    expect(initialWinSvgs).toHaveLength(3);
    expect(initialOtherSvgs).toHaveLength(12);
    expect(randomSpy).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(Array.from(container.querySelectorAll(".win svg"))).toEqual(
      initialWinSvgs,
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const secondCycleWinSvgs = Array.from(
      container.querySelectorAll(".win svg"),
    );
    expect(secondCycleWinSvgs).toHaveLength(3);
    for (let i = 0; i < 3; i += 1) {
      expect(secondCycleWinSvgs[i]).not.toBe(initialWinSvgs[i]);
    }
    expect(
      Array.from(container.querySelectorAll("span:not(.win) svg")),
    ).toEqual(initialOtherSvgs);
    expect(randomSpy).toHaveBeenCalledTimes(2);

    act(() => {
      vi.advanceTimersByTime(7999);
    });
    expect(Array.from(container.querySelectorAll(".win svg"))).toEqual(
      secondCycleWinSvgs,
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const thirdCycleWinSvgs = Array.from(
      container.querySelectorAll(".win svg"),
    );
    for (let i = 0; i < 3; i += 1) {
      expect(thirdCycleWinSvgs[i]).not.toBe(secondCycleWinSvgs[i]);
    }
  });

  it("does not schedule replay timers when reduced motion is preferred", () => {
    vi.useFakeTimers();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    const { container } = render(<WelcomeReels />);
    const initialWinSvgs = Array.from(container.querySelectorAll(".win svg"));

    act(() => {
      vi.advanceTimersByTime(10000);
    });

    expect(Array.from(container.querySelectorAll(".win svg"))).toEqual(
      initialWinSvgs,
    );
  });
});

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
