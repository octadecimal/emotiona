import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { Menu, MenuContent } from "../menu/index.ts";
import {
  ConfirmDialog,
  Dialog,
  DialogClose,
  dialogActionsClassName,
  dialogClassName,
} from "./index.ts";

it("styles hand-built sheets, backdrops and action rows", () => {
  expect(dialogClassName({ part: "sheet", className: "extra" })).toBe(
    "ui-dialog ui-dialog-sheet extra",
  );
  expect(dialogClassName({ part: "modalBackdrop" })).toBe(
    "ui-scrim ui-confirm-scrim",
  );
  expect(dialogClassName({ part: "backdrop" })).toBe("ui-scrim");
  expect(dialogActionsClassName("extra")).toBe("ui-dialog-actions extra");
});

it("opens a portaled dialog and restores focus on Escape", async () => {
  const user = userEvent.setup();
  const surface = createRef<HTMLDivElement>();
  const backdrop = createRef<HTMLDivElement>();
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <Dialog
        open={open}
        onOpenChange={setOpen}
        trigger={<button type="button">Details</button>}
        title="Game details"
        description="Preview the game."
        dialogProps={{ id: "details", className: "extra", ref: surface }}
        backdropProps={{ id: "backdrop", ref: backdrop }}
      >
        <DialogClose>Close</DialogClose>
      </Dialog>
    );
  }
  const { container } = render(<Example />);
  const trigger = screen.getByRole("button", { name: "Details" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Game details" });
  expect(dialog).toHaveAccessibleDescription("Preview the game.");
  expect(dialog).toHaveClass("ui-dialog-sheet", "extra");
  expect(dialog).toHaveAttribute("id", "details");
  expect(dialog).toBe(surface.current);
  expect(container).not.toContainElement(dialog);
  expect(backdrop.current).toHaveAttribute("id", "backdrop");
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("lets the product open and close a dialog without a trigger and restores focus", async () => {
  const onOpenChange = vi.fn();
  const view = (open: boolean) => (
    <>
      <button type="button">Details</button>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title="Details"
        description="Preview the game."
      >
        <DialogClose>Close</DialogClose>
      </Dialog>
    </>
  );
  const { rerender } = render(view(false));
  const opener = screen.getByRole("button", { name: "Details" });
  opener.focus();
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(view(true));
  expect(screen.getByRole("dialog", { name: "Details" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  rerender(view(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  await waitFor(() => expect(opener).toHaveFocus());
});

it("blocks Escape, Cancel, and the backdrop while pending and restores focus on external close", async () => {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const backdrop = createRef<HTMLDivElement>();
  const renderDialog = (open: boolean, pending: boolean) => (
    <>
      <button type="button">Delete</button>
      <ConfirmDialog
        open={open}
        pending={pending}
        title="Delete draft?"
        description="This cannot be undone."
        confirmLabel="Delete draft"
        error="Temporary failure."
        onConfirm={onConfirm}
        onCancel={onCancel}
        dialogProps={{ "data-layer": "confirm" }}
        backdropProps={{ ref: backdrop, "data-layer": "backdrop" }}
      />
    </>
  );
  const { rerender } = render(renderDialog(false, false));
  const opener = screen.getByRole("button", { name: "Delete" });
  await user.click(opener);
  rerender(renderDialog(true, false));
  const dialog = screen.getByRole("alertdialog", { name: "Delete draft?" });
  const cancel = screen.getByRole("button", { name: "Cancel" });
  expect(dialog).toHaveAttribute("data-layer", "confirm");
  expect(backdrop.current).toHaveAttribute("data-layer", "backdrop");
  expect(cancel).toHaveFocus();
  expect(screen.getByRole("alert")).toHaveTextContent("Temporary failure.");
  await user.keyboard("{Escape}");
  expect(onCancel).toHaveBeenCalledTimes(1);

  rerender(renderDialog(true, true));
  expect(cancel).toBeDisabled();
  const confirm = screen.getByRole("button", { name: "Delete draft" });
  expect(confirm).toBeDisabled();
  await user.click(cancel);
  await user.click(confirm);
  await user.keyboard("{Escape}");
  if (!backdrop.current) throw new Error("Missing confirmation backdrop");
  await user.click(backdrop.current);
  expect(dialog).toBeInTheDocument();
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();

  rerender(renderDialog(false, true));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(onCancel).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(opener).toHaveFocus());
});

const confirmation = {
  title: "Delete draft?",
  description: "This cannot be undone.",
  confirmLabel: "Delete draft",
};

it.each([
  [
    "menu",
    <Menu open onOpenChange={vi.fn()}>
      <MenuContent aria-label="Actions">Duplicate</MenuContent>
    </Menu>,
    "dialog",
  ],
  [
    "dialog",
    <Dialog
      open
      onOpenChange={vi.fn()}
      title="Details"
      description="Preview the game."
    />,
    "dialog",
  ],
  [
    "confirmation",
    <ConfirmDialog
      {...confirmation}
      open
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />,
    "alertdialog",
  ],
] as const)(
  "inherits the document theme in the open %s",
  (_part, element, role) => {
    const html = document.documentElement;
    const previousTheme = html.getAttribute("data-theme");
    const style = document.createElement("style");
    style.textContent =
      '[data-theme="portal-test"] { --portal-color: rgb(22, 33, 44); }';
    document.head.append(style);
    html.dataset.theme = "portal-test";
    try {
      render(element);
      expect(
        getComputedStyle(screen.getByRole(role)).getPropertyValue(
          "--portal-color",
        ),
      ).toBe("rgb(22, 33, 44)");
    } finally {
      style.remove();
      if (previousTheme === null) html.removeAttribute("data-theme");
      else html.setAttribute("data-theme", previousTheme);
    }
  },
);

it("portals confirmation content outside the product container", () => {
  const { container } = render(
    <ConfirmDialog
      {...confirmation}
      open
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />,
  );
  expect(container).not.toContainElement(screen.getByRole("alertdialog"));
});

it("allows the product to close an idle confirmation without cancelling", () => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const { rerender } = render(
    <ConfirmDialog
      {...confirmation}
      open
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  rerender(
    <ConfirmDialog
      {...confirmation}
      open={false}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(onCancel).not.toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();
});

it("calls each enabled confirmation handler once when its button is clicked", async () => {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(
    <ConfirmDialog
      {...confirmation}
      open
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Delete draft" }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it("focuses an initially pending confirmation and disables its extra action", async () => {
  const user = userEvent.setup();
  const onExtra = vi.fn();
  render(
    <ConfirmDialog
      {...confirmation}
      open
      pending
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      extraAction={{ label: "Archive draft", onClick: onExtra }}
    />,
  );
  expect(screen.getByRole("alertdialog")).toHaveFocus();
  const extra = screen.getByRole("button", { name: "Archive draft" });
  expect(extra).toBeDisabled();
  await user.click(extra);
  expect(onExtra).not.toHaveBeenCalled();
});
