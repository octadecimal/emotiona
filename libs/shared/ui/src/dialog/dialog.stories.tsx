import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "../button/index.ts";
import { ConfirmDialog, Dialog, DialogActions, DialogClose } from "./index.ts";

const meta = { title: "Parts/Dialog", component: Dialog } satisfies Meta<
  typeof Dialog
>;
export default meta;

function DetailsDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={<Button variant="secondary">Game details</Button>}
      title="Game details"
      description="Review the game before exporting."
    >
      <DialogActions>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            Close
          </Button>
        </DialogClose>
      </DialogActions>
    </Dialog>
  );
}

function DeleteDialog({
  pending = false,
  error,
}: {
  readonly pending?: boolean;
  readonly error?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Delete draft
      </Button>
      <ConfirmDialog
        open={open}
        title="Delete draft?"
        description="This cannot be undone."
        confirmLabel={pending ? "Deleting…" : "Delete draft"}
        pending={pending}
        error={error}
        extraAction={{ label: "Archive draft", onClick: () => setOpen(false) }}
        onConfirm={() => setOpen(false)}
        onCancel={() => setOpen(false)}
      >
        {pending && (
          <Button type="button" onClick={() => setOpen(false)}>
            Close from the product
          </Button>
        )}
      </ConfirmDialog>
    </>
  );
}

export const Details: StoryObj = { render: () => <DetailsDialog /> };
export const Confirm: StoryObj = { render: () => <DeleteDialog /> };
export const Pending: StoryObj = { render: () => <DeleteDialog pending /> };
export const Error: StoryObj = {
  render: () => <DeleteDialog error="Temporary failure." />,
};
