import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import { orchardLines } from "../model/lines-starter";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";

async function renderPaylines(initial = decodeLinesDraft(orchardLines)) {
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
  await user.click(screen.getByRole("button", { name: "Paylines" }));
  await screen.findByRole("region", { name: "Payline editor" });
  return { user, draft };
}

describe("Paylines variable dimensions and staggered layouts", () => {
  it("renders a 6×4 PathBoard, mirrors across 4 rows, and generates sets cleanly", async () => {
    const initial = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
      reels: 6,
      rows: 4,
    });
    const { user, draft } = await renderPaylines(initial);
    const editor = screen.getByRole("region", { name: "Payline editor" });
    const board = within(editor).getByRole("group", {
      name: "Payline positions",
    });

    expect(board.style.getPropertyValue("--grid-reels")).toBe("6");
    expect(board.style.getPropertyValue("--grid-rows")).toBe("4");
    expect(board).toHaveAttribute("data-dense", "true");
    expect(within(board).getAllByRole("button")).toHaveLength(24);
    expect(within(editor).getByText(/4,096 possible/)).toBeVisible();

    // Select Line 2 (top row [0,0,0,0,0,0]) and mirror to row 3 ([3,3,3,3,3,3]).
    await user.click(
      within(editor).getByRole("button", { name: "Line 2 enabled" }),
    );
    await user.click(screen.getByRole("button", { name: /^Mirror$/u }));
    expect(draft.revision.get().value.lines[1]?.rows).toEqual([
      3, 3, 3, 3, 3, 3,
    ]);

    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    const heat = within(inspector).getByRole("group", {
      name: "Enabled line coverage",
    });
    expect(heat.querySelectorAll("span")).toHaveLength(24);
    expect(within(inspector).getByLabelText("Unique lines")).toHaveAttribute(
      "max",
      "1024",
    );

    await user.click(
      within(inspector).getByRole("button", { name: "Generate lines" }),
    );
    expect(draft.revision.get().value.lines).toHaveLength(20);
    expect(
      draft.revision.get().value.lines.every((line) => line.rows.length === 6),
    ).toBe(true);
  });

  it("marks inactive staggered cells non-editable and snaps Mirror ↕ to active cells", async () => {
    const initial = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 2]] },
    );
    const { user, draft } = await renderPaylines(initial);
    const editor = screen.getByRole("region", { name: "Payline editor" });
    const board = within(editor).getByRole("group", {
      name: "Payline positions",
    });

    expect(
      within(board).getByRole("img", { name: "Inactive reel 1, row 4" }),
    ).toBeVisible();
    expect(
      within(board).getByRole("img", { name: "Inactive reel 3, row 3" }),
    ).toBeVisible();

    await user.click(
      within(editor).getByRole("button", { name: "Line 2 enabled" }),
    );
    await user.click(screen.getByRole("button", { name: /^Mirror$/u }));
    const mirrored = draft.revision.get().value.lines[1]?.rows;
    expect(mirrored).toEqual([2, 3, 4, 3, 2]);
  });

  it("surfaces an inline alert instead of throwing when generated lines exceed the candidate limit", async () => {
    const initial = resizeDraftDimensions(decodeLinesDraft(orchardLines), {
      reels: 6,
      rows: 4,
    });
    const { user, draft } = await renderPaylines(initial);
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    const countInput = within(inspector).getByLabelText("Unique lines");
    const linesBefore = draft.revision.get().value.lines.length;

    await user.clear(countInput);
    await user.type(countInput, "300");
    await user.click(
      within(inspector).getByRole("button", { name: "Generate lines" }),
    );

    expect(within(inspector).getByRole("alert")).toHaveTextContent(
      /4000 candidate limit/i,
    );
    expect(draft.revision.get().value.lines).toHaveLength(linesBefore);

    await user.clear(countInput);
    await user.type(countInput, "10");
    expect(within(inspector).queryByRole("alert")).toBeNull();
    await user.click(
      within(inspector).getByRole("button", { name: "Generate lines" }),
    );
    expect(draft.revision.get().value.lines).toHaveLength(10);
  });
});
