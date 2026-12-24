import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../stage-kit/confirm-dialog";
import { FieldError } from "../../stage-kit/field-error";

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
      open={open}
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className="ui-scrim ui-confirm-scrim"
          data-studio-dialog=""
        />
        <Dialog.Content
          className="ui-dialog ui-dialog-sheet"
          data-studio-dialog=""
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          <Dialog.Title className="ui-heading ui-dialog-title">
            Rename game
          </Dialog.Title>
          <Dialog.Description className="ui-dialog-description">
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
              <input
                className="ui-field"
                maxLength={120}
                value={value}
                disabled={pending}
                aria-invalid={error ? true : undefined}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
            <FieldError>{error}</FieldError>
            <div className="ui-dialog-actions">
              <Dialog.Close
                type="button"
                className="button button-secondary"
                disabled={pending}
              >
                Cancel
              </Dialog.Close>
              <button
                type="submit"
                className="button button-primary"
                disabled={!trimmed || pending}
              >
                {pending ? "Saving…" : "Save name"}
              </button>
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

export function SharingDialog({
  title,
  revision,
  hasRuns,
  pending,
  error,
  onConfirm,
  onCancel,
  restoreFocus,
}: {
  title: string;
  revision: string | undefined;
  hasRuns: boolean;
  pending: boolean;
  error: string;
  onConfirm: () => void;
  onCancel: () => void;
  restoreFocus: () => void;
}) {
  const description = `${
    revision
      ? `This makes “${title}” public. Any signed-in member with the link can see and copy this revision, including its artwork. Your draft, other revisions and generated runs stay private.`
      : "Every shared link to this game stops working. Making the game public again doesn't bring them back. You would need to share each revision again. Copies that other members already made stay theirs."
  }${
    revision && hasRuns
      ? " This game also has results from the original Studio. While it is public, other members can find the game and read and copy those results through the API, even without the link."
      : ""
  }`;

  return (
    <ConfirmDialog
      open
      title={revision ? `Share “${revision}”?` : `Make “${title}” private?`}
      description={description}
      confirmLabel={revision ? "Make public and share" : "Make private"}
      confirmTone={revision ? "primary" : "danger"}
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      dataAttributes={{ "data-sharing-dialog": "" }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        restoreFocus();
      }}
    />
  );
}
