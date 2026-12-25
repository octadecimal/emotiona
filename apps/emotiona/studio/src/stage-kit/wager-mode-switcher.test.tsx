import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft, linesMode } from "../model/lines-draft";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";
import { WagerModeSwitcher } from "./wager-mode-switcher";
import {
  WAGER_MODES_UI_ENABLED,
  defaultAnteBetMode,
  defaultBuyBonusMode,
} from "../model/wager-modes";

describe("<WagerModeSwitcher>", () => {
  it("renders nothing when no alternate wager modes are enabled (zero clutter on 1× games)", () => {
    const initial = decodeLinesDraft(orchardFreeSpins);
    const draft = createStudioDraft(initial, decodeLinesDraft, linesMode.id);
    const { container } = render(<WagerModeSwitcher draft={draft} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders Base and enabled alternate wager mode pills and switches activeWagerModeId cleanly", async () => {
    const user = userEvent.setup();
    const ante = defaultAnteBetMode();
    const buyFs = defaultBuyBonusMode("free-spins");
    const initial = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [ante, buyFs],
    });
    const draft = createStudioDraft(initial, decodeLinesDraft, linesMode.id);

    render(<WagerModeSwitcher draft={draft} />);

    const group = screen.getByRole("group", { name: "Active wager mode" });
    const baseBtn = within(group).getByRole("button", { name: "Base · 1×" });
    const anteBtn = within(group).getByRole("button", {
      name: "Ante Bet · 1.25×",
    });
    const buyBtn = within(group).getByRole("button", {
      name: "Buy Free Spins · 100×",
    });

    expect(baseBtn).toHaveAttribute("aria-pressed", "true");
    expect(anteBtn).toHaveAttribute("aria-pressed", "false");
    expect(buyBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(anteBtn);
    expect(draft.revision.get().value.activeWagerModeId).toBe(ante.id);
    expect(anteBtn).toHaveAttribute("aria-pressed", "true");
    expect(baseBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(buyBtn);
    expect(draft.revision.get().value.activeWagerModeId).toBe(buyFs.id);
    expect(buyBtn).toHaveAttribute("aria-pressed", "true");

    await user.click(baseBtn);
    expect(draft.revision.get().value.activeWagerModeId).toBeUndefined();
    expect(baseBtn).toHaveAttribute("aria-pressed", "true");

    // Undo restores Buy Free Spins
    draft.undo();
    expect(draft.revision.get().value.activeWagerModeId).toBe(buyFs.id);
  });

  it("mounts inside StudioShell when WAGER_MODES_UI_ENABLED is true", () => {
    expect(WAGER_MODES_UI_ENABLED).toBe(true);
    const initial = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [defaultAnteBetMode(), defaultBuyBonusMode("free-spins")],
    });
    const draft = createStudioDraft(initial, decodeLinesDraft, linesMode.id);

    render(
      <StudioShell
        available={["game", "targets", "optimize"]}
        draft={draft}
        registry={studioRegistry}
        source={{
          id: "wager-shell-test",
          name: "Wager Shell Test",
          label: "Wager Shell Test",
          kind: "template",
          input: () => initial,
        }}
        stage="optimize"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    expect(
      screen.getByRole("group", { name: "Active wager mode" }),
    ).toBeVisible();
  });
});
