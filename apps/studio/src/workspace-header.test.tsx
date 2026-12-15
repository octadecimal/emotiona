import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { createSessionGame } from "./session";
import { WorkspaceHeader } from "./workspace-header";

it("uses account menu keys to choose a section from the persistent launcher", async () => {
  const user = userEvent.setup();
  const onTour = vi.fn();
  render(
    <WorkspaceHeader
      active
      game={createSessionGame("example", "Solar Ridge")}
      onHome={() => {}}
      onTour={onTour}
      suspended={false}
      onAccount={() => {}}
      onAccounts={() => {}}
      onHelpOpenChange={() => {}}
      onChangelogOpenChange={() => {}}
    >
      <h1>Personal workspace</h1>
    </WorkspaceHeader>,
  );

  const launcher = screen.getByRole("button", { name: "Guided tour" });
  launcher.focus();
  await user.keyboard("{ArrowUp}");
  const menu = within(screen.getByRole("menu", { name: "Guided tour" }));
  expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(
    [
      "Take the full tour",
      "1. What is Emotiona?",
      "2. How it works",
      "3. Fixed Payouts",
      "4. Symbols",
      "5. Reel Strips",
      "6. Check, keep and share",
    ],
  );
  expect(
    menu.getByRole("menuitem", { name: "6. Check, keep and share" }),
  ).toHaveFocus();
  expect(
    screen.getByRole("heading", { name: "Personal workspace" }),
  ).toBeVisible();
  expect(onTour).not.toHaveBeenCalled();

  await user.keyboard("{Home}");
  expect(
    menu.getByRole("menuitem", { name: "Take the full tour" }),
  ).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(launcher).toHaveFocus();

  await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}");
  expect(onTour).toHaveBeenCalledExactlyOnceWith("fixed-payouts", launcher);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(launcher).toHaveFocus();
});
