import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { ConfirmDialog, Dialog, DialogClose } from "./index.ts";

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
