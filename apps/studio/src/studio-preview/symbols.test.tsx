import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "./host";
import { studioPreviewRegistry } from "./production";

async function openSymbolsInspector(
  user: ReturnType<typeof userEvent.setup>,
  viewer: string,
) {
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer={viewer}>
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Symbols" }));
  const library = within(screen.getByRole("group", { name: "Symbol library" }));
  const diamond = library.getByRole("button", { name: "Diamond" });
  await user.click(diamond);
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  return { library, diamond, inspector };
}

it("commits a slider drag as a single undoable step and toggles lock pills", async () => {
  const user = userEvent.setup();
  const { diamond, inspector } = await openSymbolsInspector(
    user,
    "symbols-slider",
  );

  expect(diamond).toHaveAttribute("aria-pressed", "true");
  expect(inspector.getByText("Premium · Enabled")).toBeVisible();
  expect(inspector.getByText("8.0% target share")).toBeVisible();
  expect(inspector.getByText("25×")).toBeVisible();

  const settings = inspector
    .getByText("Symbol settings")
    .closest("details") as HTMLDetailsElement;
  expect(settings.open).toBe(false);

  const weightSlider = inspector.getByRole("slider", { name: "Weight" });
  expect(weightSlider).toHaveValue("8");

  fireEvent.pointerDown(weightSlider, { button: 0, pointerId: 1 });
  fireEvent.change(weightSlider, { target: { value: "12" } });
  fireEvent.change(weightSlider, { target: { value: "20" } });
  fireEvent.pointerUp(weightSlider, { button: 0, pointerId: 1 });

  expect(weightSlider).toHaveValue("20");
  expect(
    inspector.getByRole("button", { name: "Weight: ◆ Locked" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(weightSlider).toHaveValue("8");
  expect(inspector.getByRole("button", { name: "Weight: Auto" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Redo" }));
  expect(weightSlider).toHaveValue("20");
  expect(
    inspector.getByRole("button", { name: "Weight: ◆ Locked" }),
  ).toBeVisible();

  await user.click(inspector.getByRole("button", { name: "Weight: ◆ Locked" }));
  expect(inspector.getByRole("button", { name: "Weight: Auto" })).toBeVisible();

  const clusteringPill = inspector.getByRole("button", {
    name: "Clustering: Auto",
  });
  await user.click(clusteringPill);
  expect(
    inspector.getByRole("button", { name: "Clustering: ◆ Locked" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(
    inspector.getByRole("button", { name: "Clustering: Auto" }),
  ).toBeVisible();
});

it("navigates to Reels and Paytable from the Symbol inspector actions", async () => {
  const user = userEvent.setup();
  const { inspector } = await openSymbolsInspector(user, "symbols-nav");

  await user.click(inspector.getByRole("button", { name: "Find on reels →" }));
  expect(
    screen.getByRole("button", {
      name: "Reel 1, stop 3, Diamond, visible middle",
    }),
  ).toHaveAttribute("aria-pressed", "true");

  await user.click(screen.getByRole("button", { name: "Symbols" }));
  await user.click(screen.getByRole("button", { name: "Edit awards" }));
  expect(
    screen.getByRole("button", { name: "Diamond, 5 matches, 25×, Auto" }),
  ).toHaveAttribute("aria-pressed", "true");
});
