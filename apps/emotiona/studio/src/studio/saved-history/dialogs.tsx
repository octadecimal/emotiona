import { dialogClassName, dialogActionsClassName } from "@slotbench/ui/dialog";
import { Field } from "@slotbench/ui/field";
import { buttonClassName, Button } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../stage-kit/draft-confirm-dialog";
import { FieldError } from "@slotbench/ui/field-error";
import { useDismissable } from "../../stage-kit/dismissal";

export function RenameDialog({
  open,
  initialTitle,
  pending,
  error,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  initialTitle: string;
  pending: boolean;
  error: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (nextTitle: string) => void;
}) {
  const [value, setValue] = useState(initialTitle);
  const trimmed = value.trim();

  useEffect(() => {
    if (open) setValue(initialTitle);
  }, [open, initialTitle]);

  return (
    <Dialog.Root
      open={useDismissable(open, () => onOpenChange(false))}
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className={dialogClassName({ part: "modalBackdrop" })}
          data-studio-dialog=""
        />
        <Dialog.Content
          className={dialogClassName({ part: "sheet" })}
          data-studio-dialog=""
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <Dialog.Title className={dialogClassName({ part: "title" })}>
            Rename game
          </Dialog.Title>
          <Dialog.Description
            className={dialogClassName({ part: "description" })}
          >
            Choose a new title for this saved game.
          </Dialog.Description>
          <form
            className="studio-lifecycle-dialog-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!trimmed || pending) return;
              onConfirm(trimmed);
            }}
          >
            <label className="studio-lifecycle-field">
              Game name
              <Field
                maxLength={120}
                value={value}
                disabled={pending}
                aria-invalid={error ? true : undefined}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
            <FieldError>{error}</FieldError>
            <div className={dialogActionsClassName()}>
              <Dialog.Close
                type="button"
                className={buttonClassName({ variant: "secondary" })}
                disabled={pending}
              >
                Cancel
              </Dialog.Close>
              <Button
                type="submit"
                variant="primary"
                disabled={!trimmed || pending}
              >
                {pending ? "Saving…" : "Save name"}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DeleteConfirmDialog({
  target,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  target: { readonly gameId: string; readonly title: string } | null;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open={target !== null}
      title={target ? `Delete “${target.title}” permanently?` : "Delete game?"}
      description="This permanently removes the saved draft, its named revisions, and generation runs or exports linked to this saved game (active downloads finish first), including runs made before its first save. Independent copies and personal templates stay intact. This cannot be undone."
      confirmLabel={pending ? "Deleting…" : "Delete permanently"}
      confirmTone="danger"
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

export function ArchiveConfirmDialog({
  target,
  dirty,
  isPublic,
  pending,
  error,
  onCancel,
  onArchive,
  onSaveAndArchive,
}: {
  target: { readonly gameId: string; readonly title: string } | null;
  dirty: boolean;
  isPublic: boolean;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onArchive: () => void;
  onSaveAndArchive?: () => void;
}) {
  const description = `${
    dirty
      ? "You have unsaved edits in this tab. Save them before archiving, or discard them and archive the last saved version."
      : isPublic
        ? "Archiving hides this game from your active list, switches its visibility to private, and revokes access to public and shared revision links. Restoring keeps it private until you share a revision again."
        : "Archiving hides this game from your active list. You can restore or duplicate it later from Archived."
  }${
    dirty && isPublic
      ? " Archiving also switches visibility to private and revokes public and shared revision links."
      : ""
  }`;

  return (
    <ConfirmDialog
      open={target !== null}
      title={target ? `Archive “${target.title}”?` : "Archive game?"}
      description={description}
      confirmLabel={
        pending
          ? "Archiving…"
          : dirty
            ? "Discard edits & archive"
            : "Archive game"
      }
      confirmTone={dirty ? "danger" : "primary"}
      extraAction={
        dirty && onSaveAndArchive
          ? {
              label: pending ? "Archiving…" : "Save & archive",
              onClick: onSaveAndArchive,
              tone: "primary",
            }
          : undefined
      }
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onArchive}
    />
  );
}
