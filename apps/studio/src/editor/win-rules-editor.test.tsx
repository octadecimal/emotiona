import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import {
  decodeLinesDraft,
  draftDimensions,
  linesAuthoringJson,
  resizeDraftDimensions,
} from "../model/lines-draft";
import * as scenarioClient from "./lines-scenario-client";
import { orchardLines } from "../model/lines-starter";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";
import { winRulesBuffer } from "./win-rules-editor";

async function renderWinRules(initial = decodeLinesDraft(orchardLines)) {
  vi.spyOn(scenarioClient, "evaluateScenario").mockResolvedValue({
    total: 0n,
    trace: [],
    candidates: undefined,
  });
  const user = userEvent.setup();
  const draft = createStudioDraft(initial, decodeLinesDraft, "base");
  const source = studioRegistry.sources[0]!;
  render(
    <StudioShell
      available={["game", "targets", "optimize"]}
      draft={draft}
      registry={studioRegistry}
      source={source}
      modes={studioRegistry.modes(initial)}
      stage="game"
      visible
      onStage={() => undefined}
      exitButton={null}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Win rules" }));
  await screen.findByRole("region", { name: "Painted scenario" });
  return { user, draft };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WinRulesEditor Grid Dimensions and buffer synchronization", () => {
  it("resizes via presets and steppers as single undoable edits and omits full layout", async () => {
    const { user, draft } = await renderWinRules();
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });

    expect(within(panel).getByText("15 / 64 cells")).toBeVisible();
    expect(within(panel).getByRole("button", { name: "5×3" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(within(panel).getByRole("button", { name: "6×4" }));
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 6,
      rows: 4,
    });
    expect(draft.revision.get().value.strips).toHaveLength(6);
    expect(draft.revision.get().value.winRules?.layout).toBeUndefined();
    expect(within(panel).getByText("24 / 64 cells")).toBeVisible();
    expect(linesAuthoringJson(draft.revision.get().value)).toContain(
      '"evaluatorVersion":8',
    );
    expect(linesAuthoringJson(draft.revision.get().value)).not.toContain(
      '"layout"',
    );

    await user.click(
      within(panel).getByRole("button", { name: "Increase reels" }),
    );
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 7,
      rows: 4,
    });
    expect(within(panel).getByText("28 / 64 cells")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 6,
      rows: 4,
    });

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 5,
      rows: 3,
    });
    expect(draft.revision.get().value.dimensions).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "Redo" }));
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 6,
      rows: 4,
    });
  });

  it("disables Grid Dimensions while winRulesBuffer has uncommitted edits and resets buffer on Undo/Redo", async () => {
    const { user, draft } = await renderWinRules();
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });

    // Commit a non-default resize first so Undo has a previous revision.
    await user.click(within(panel).getByRole("button", { name: "5×4" }));
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 5,
      rows: 4,
    });

    await user.selectOptions(
      screen.getByLabelText("Award resolution"),
      "highest",
    );

    expect(
      within(panel).getByText(
        "Apply or cancel pending win rule changes before resizing.",
      ),
    ).toBeVisible();
    expect(within(panel).getByRole("button", { name: "6×4" })).toBeDisabled();
    expect(
      within(panel).getByRole("button", { name: "Increase reels" }),
    ).toBeDisabled();
    expect(winRulesBuffer(draft).get()).toBeDefined();

    // Undo resets winRulesBuffer cleanly.
    act(() => draft.undo());
    expect(winRulesBuffer(draft).get()).toBeUndefined();
    expect(draft.pending.get()).toBe(false);
    expect(within(panel).getByRole("button", { name: "6×4" })).toBeEnabled();
  });

  it("migrates paylines, reel weights, and patterns atomically on Apply win rules and omits full layout", async () => {
    const initial = decodeLinesDraft({
      ...orchardLines,
      reelWeights: [
        {
          reel: 1,
          rows: [
            {
              symbolId: "diamond",
              weight: 8,
              minSeparation: 0,
              maxStack: 120,
              maxVisible: 3,
            },
          ],
        },
      ],
    });
    const { user, draft } = await renderWinRules(initial);
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    await user.click(
      screen.getByRole("button", { name: "Enable custom layout" }),
    );

    // Applying without changing heights/cells omits full rectangular layout.
    await user.click(screen.getByRole("button", { name: "Apply win rules" }));
    expect(draft.revision.get().value.winRules?.layout).toBeUndefined();

    // Shrinking Reel 2 to 2 rows and masking [2, 2] atomically migrates paylines and maxVisible.
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    await user.click(
      screen.getByRole("button", { name: "Enable custom layout" }),
    );
    await user.selectOptions(screen.getByLabelText("Reel 2 rows"), "2");
    await user.click(
      screen.getByRole("button", { name: "Layout reel 3, row 3" }),
    );
    await user.click(screen.getByRole("button", { name: "Apply win rules" }));

    const next = draft.revision.get().value;
    expect(next.winRules?.layout).toEqual({
      heights: [3, 2, 3, 3, 3],
      inactive: [[2, 2]],
    });
    expect(next.reelWeights?.[0]?.rows[0]?.maxVisible).toBe(2);
    expect(next.lines.every((line) => (line.rows[1] ?? 0) < 2)).toBe(true);
    expect(next.lines.every((line) => line.rows[2] !== 2)).toBe(true);
  });

  it("allows ways/pattern/cluster without custom layout on non-5×3 and hides Restore classic line wins", async () => {
    const { user, draft } = await renderWinRules();
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });

    await user.click(within(panel).getByRole("button", { name: "6×4" }));
    await user.click(
      within(screen.getByRole("group", { name: "Win rules" })).getByRole(
        "button",
        { name: /Line wins/u },
      ),
    );

    const matchType = screen.getByLabelText("Match type");
    expect(
      within(matchType).getByRole("option", { name: "Consecutive reel ways" }),
    ).toBeInTheDocument();
    expect(
      within(matchType).getByRole("option", { name: "Custom patterns" }),
    ).toBeInTheDocument();
    expect(
      within(matchType).getByRole("option", { name: "Connected clusters" }),
    ).toBeInTheDocument();

    await user.selectOptions(matchType, "pattern");
    expect(screen.getByRole("group", { name: "Edit pattern 1" })).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Pattern 1 reel 1, row 1" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Pattern 1 reel 2, row 2" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Pattern 1 reel 6, row 4" }),
    );
    await user.click(screen.getByRole("button", { name: "Apply win rules" }));

    expect(draft.revision.get().value.winRules?.rules[0]?.kind).toBe("pattern");
    expect(draft.revision.get().value.winRules?.layout).toBeUndefined();
    expect(
      screen.queryByRole("button", { name: "Restore classic line wins" }),
    ).toBeNull();
  });

  it("surfaces resize errors inline without mutating the draft", async () => {
    // A 3× grid multiplier with product stacking fits on 5×3 (15 cells) but overflows u64 on 7×7 (49 cells).
    const initial = decodeLinesDraft({
      ...orchardLines,
      winRules: {
        between: "sum",
        stack: "product",
        wilds: [],
        multipliers: [{ symbolId: "diamond", factor: 3, scope: "grid" }],
        rules: [
          {
            id: "rule-1",
            kind: "line",
            direction: "left-to-right",
            minimum: 3,
            priority: 0,
            exclusive: false,
            overlap: true,
            within: "highest-per-path",
            symbols: [],
            awards: [],
          },
        ],
      },
    });
    const { user, draft } = await renderWinRules(initial);
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });
    const revBefore = draft.revision.get().id;

    await user.click(within(panel).getByRole("button", { name: "7×7" }));
    expect(within(panel).getByRole("alert")).toHaveTextContent(/payout limit/i);
    expect(draft.revision.get().id).toBe(revBefore);
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 5,
      rows: 3,
    });
  });

  it("shows a game-wide read-only notice for Grid Dimensions in child modes", async () => {
    const initial = decodeLinesDraft(orchardFreeSpins);
    const { draft, user } = await renderWinRules(initial);

    act(() => {
      draft.setMode("free-spins");
    });
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });
    expect(
      within(panel).getByText(
        /Grid dimensions and active layout are game-wide/i,
      ),
    ).toBeVisible();
    expect(within(panel).getByRole("button", { name: "6×4" })).toBeDisabled();
    expect(
      within(panel).getByRole("button", { name: "Increase reels" }),
    ).toBeDisabled();
  });

  it("updates the active-cell badge immediately when clearing custom layout in pending winRulesBuffer", async () => {
    const staggered = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 6, rows: 5 },
      { heights: [3, 4, 5, 5, 4, 3], inactive: [[2, 2]] },
    );
    const { user } = await renderWinRules(staggered);
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });

    expect(
      within(panel).getByText("23 / 64 cells · custom layout"),
    ).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Use full 6×5 layout" }),
    );

    // Badge updates immediately before Apply win rules is clicked.
    expect(within(panel).getByText("30 / 64 cells")).toBeVisible();
    expect(within(panel).queryByText(/custom layout/i)).toBeNull();

    // Discarding pending edits restores committed badge.
    await user.click(
      screen.getByRole("button", { name: "Discard rule edits" }),
    );
    expect(
      within(panel).getByText("23 / 64 cells · custom layout"),
    ).toBeVisible();
  });

  it("allows clearing the Reels input with Backspace and typing 6 without clamping 56 to 8", async () => {
    const { user, draft } = await renderWinRules();
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });
    const reelsInput = within(panel).getByLabelText("Reels");

    expect(reelsInput).toHaveValue(5);
    await user.click(reelsInput);
    await user.keyboard("{Backspace}");
    expect(reelsInput).toHaveValue(null);
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 5,
      rows: 3,
    });

    await user.keyboard("6");
    expect(reelsInput).toHaveValue(6);
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 6,
      rows: 3,
    });

    // Clearing and blurring restores current dimension value without mutating.
    await user.keyboard("{Backspace}");
    expect(reelsInput).toHaveValue(null);
    await user.tab();
    expect(reelsInput).toHaveValue(6);

    // Out-of-range input commits clamped to 8 on Enter.
    await user.click(reelsInput);
    await user.keyboard("{Backspace}99{Enter}");
    expect(reelsInput).toHaveValue(8);
    expect(draftDimensions(draft.revision.get().value)).toEqual({
      reels: 8,
      rows: 3,
    });
  });
});
