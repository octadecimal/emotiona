import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../studio-preview/draft";
import { decodeLinesDraft } from "../studio-preview/lines-draft";
import { orchardFreeSpins } from "../studio-preview/orchard-free-spins";
import { StudioSavedGameIdProvider } from "../studio-preview/saved-game-id";
import { themePresets, withThemeKit } from "../studio-preview/theme-kit";
import type { VisualThemeKit } from "../studio-preview/theme-kit";
import { PlaytestView } from "./playtest-view";

vi.mock("../generation/selection", () => ({
  useGenerationSelection: () => null,
}));

const gameId = "0123456789abcdef0123456789abcdef";
const logoAssetId = "1".repeat(64);
const artId = "2".repeat(64);

function renderPlaytest(themeKit?: VisualThemeKit, savedGameId?: string) {
  const base = decodeLinesDraft(orchardFreeSpins);
  const themed = themeKit ? withThemeKit(base, themeKit) : base;
  const draft = createStudioDraft(
    {
      ...themed,
      symbols: themed.symbols.map((symbol) => ({
        ...symbol,
        artwork: {
          assetId: artId,
          mimeType: "image/png" as const,
          width: 64,
          height: 64,
        },
      })),
    },
    decodeLinesDraft,
    "base",
  );
  const { container } = render(
    <StudioSavedGameIdProvider gameId={savedGameId}>
      <PlaytestView
        draft={draft}
        source={{
          id: "orchard-free-spins",
          name: "Orchard Free Spins",
          label: "Orchard Free Spins",
          kind: "template",
          input: () => orchardFreeSpins,
        }}
        returnStage="game"
        launchOptions={{ fromStage: "game" }}
        onClose={vi.fn()}
        openStage={vi.fn()}
      />
    </StudioSavedGameIdProvider>,
  );
  return {
    container,
    root: screen.getByRole("region", {
      name: "Emotiona Studio Interactive Playtest",
    }),
    logo: () => container.querySelector(".pt-cabinet-logo"),
  };
}

describe("Playtest visual kit", () => {
  it("keeps the Studio look for a game without a theme kit", () => {
    const { root, logo } = renderPlaytest(undefined, gameId);
    expect(root).not.toHaveAttribute("data-symbol-frame");
    expect(root).not.toHaveAttribute("data-badge-style");
    expect(root).not.toHaveAttribute("style");
    expect(logo()).toBeNull();
  });

  it("applies the theme kit, logo and symbol artwork to the cabinet", () => {
    const { root, logo } = renderPlaytest(
      { ...themePresets["arctic-crystal"], logoAssetId },
      gameId,
    );
    expect(root).toHaveAttribute("data-symbol-frame", "pill");
    expect(root).toHaveAttribute("data-badge-style", "glass");
    expect(root.style.getPropertyValue("--tk-cabinet-bg")).toBe("#0e1924");
    expect(root.style.getPropertyValue("--tk-accent")).toBe("#6ed3ff");
    // Dark text on the pale accent, light text on the dark cabinet.
    expect(root.style.getPropertyValue("--pt-accent-ink")).toBe("#0b0f16");
    expect(root.style.getPropertyValue("--pt-cabinet-ink")).toBe("#ffffff");

    expect(logo()).toHaveAttribute(
      "src",
      `/api/games/${gameId}/assets/${logoAssetId}`,
    );
    expect(logo()).toHaveAttribute("alt", "");
    expect(logo()?.closest(".pt-cabinet")).not.toBeNull();

    const grid = screen.getByRole("img", { name: "5 by 3 reel grid" });
    const artwork = grid.querySelectorAll("img");
    expect(artwork).toHaveLength(15);
    expect(artwork[0]).toHaveAttribute(
      "src",
      `/api/games/${gameId}/assets/${artId}`,
    );
  });

  it("falls back when the logo or artwork fails to load", () => {
    const { logo } = renderPlaytest(
      { ...themePresets["arctic-crystal"], logoAssetId },
      gameId,
    );
    fireEvent.error(logo()!);
    expect(logo()).toBeNull();

    const cell = screen
      .getByRole("img", { name: "5 by 3 reel grid" })
      .querySelector<HTMLElement>('[data-cell="0,0"]')!;
    fireEvent.error(cell.querySelector("img")!);
    expect(cell.querySelector("img")).toBeNull();
    expect(cell.querySelector(".studio-symbol-glyph")).not.toBeNull();
    expect(within(cell).getByText(/\w/u)).toBeVisible();
  });

  it("skips the logo until the game is saved", () => {
    const { logo, root } = renderPlaytest({
      ...themePresets["arctic-crystal"],
      logoAssetId,
    });
    expect(root).toHaveAttribute("data-symbol-frame", "pill");
    expect(logo()).toBeNull();
  });
});
