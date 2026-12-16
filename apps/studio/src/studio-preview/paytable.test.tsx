import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "./host";
import { studioPreviewRegistry } from "./production";

it("locks an exact pay only after validating its increment and restores it on undo", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="paytable-test">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  await user.click(screen.getByRole("button", { name: "Try Studio preview" }));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  expect(screen.queryByRole("button", { name: "Paytable" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  const cell = () =>
    screen.getByRole("button", { name: /^Diamond, 5 matches/ });
  await user.click(cell());
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  await user.click(
    inspector.getByRole("button", { name: "Enter exact award" }),
  );
  const amount = inspector.getByLabelText("Award ×");
  await user.clear(amount);
  await user.type(amount, "25.05");
  await user.click(inspector.getByRole("button", { name: "Apply & lock" }));
  expect(inspector.getByRole("alert")).toHaveTextContent("multiple of 0.1×");
  expect(cell()).toHaveTextContent("25×");

  await user.clear(amount);
  await user.type(amount, "25.1");
  await user.click(inspector.getByRole("button", { name: "Apply & lock" }));
  expect(cell()).toHaveAccessibleName("Diamond, 5 matches, 25.1×, Locked");
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(cell()).toHaveAccessibleName("Diamond, 5 matches, 25×, Auto");
});

it("preserves unapplied paytable input when preview capability is withdrawn", async () => {
  const user = userEvent.setup();
  function host(available: boolean) {
    return (
      <StudioPreviewHost
        registry={
          available
            ? studioPreviewRegistry
            : { ...studioPreviewRegistry, capabilities: new Set() }
        }
        viewer="paytable-rollback"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>
    );
  }
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Try Studio preview" }));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Paytable" }));
  await user.click(screen.getByRole("button", { name: /^Cherry, 3 matches/ }));
  await user.click(screen.getByRole("button", { name: "Enter exact award" }));
  const amount = screen.getByLabelText("Award ×");
  await user.clear(amount);
  await user.type(amount, "0.3");

  await act(async () => {
    rerender(host(false));
    await Promise.resolve();
  });
  expect(screen.queryByRole("table", { name: "Paytable" })).toBeNull();
  expect(amount).toHaveValue("0.3");
  await user.click(
    screen.getByRole("button", { name: "Return to existing Studio" }),
  );
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  await act(async () => {
    rerender(host(true));
    await Promise.resolve();
  });
  await user.click(screen.getByRole("button", { name: "Apply & lock" }));
  expect(
    screen.getByRole("button", { name: "Cherry, 3 matches, 0.3×, Locked" }),
  ).toBeVisible();
});
