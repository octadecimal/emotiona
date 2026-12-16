import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "./host";
import { studioPreviewRegistry } from "./production";

it("opens a real Symbols editor through the production opt-in", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="preview-test">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );
  expect(screen.queryByRole("heading", { name: "Symbol library" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Try Studio preview" }));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  expect(screen.getByRole("heading", { name: "Symbol library" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  expect(screen.getByRole("heading", { name: "Diamond" })).toBeVisible();
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Diamond ");
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  expect(name).toHaveValue("Diamond");
});

it("holds unapplied input and exact selection when capability is withdrawn", async () => {
  const user = userEvent.setup();
  function host(available: boolean) {
    return (
      <StudioPreviewHost
        registry={
          available
            ? studioPreviewRegistry
            : { ...studioPreviewRegistry, capabilities: new Set() }
        }
        viewer="rollback-test"
      >
        <StudioPreviewEntry />
      </StudioPreviewHost>
    );
  }
  const { rerender } = render(host(true));
  await user.click(screen.getByRole("button", { name: "Try Studio preview" }));
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Diamond" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Unapplied");

  rerender(host(false));
  expect(
    screen.getByRole("heading", { name: "Editors unavailable" }),
  ).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Symbol library" })).toBeNull();
  expect(name).not.toBeVisible();
  expect(name).toHaveValue("Unapplied");
  await user.click(
    screen.getByRole("button", { name: "Return to existing Studio" }),
  );
  expect(screen.getByRole("alertdialog")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  rerender(host(true));
  await user.click(screen.getByRole("button", { name: "Apply changes" }));
  expect(screen.getByRole("heading", { name: "Unapplied" })).toBeVisible();
  expect(screen.getByRole("combobox", { name: "Game mode" })).toHaveValue(
    "base",
  );
});
