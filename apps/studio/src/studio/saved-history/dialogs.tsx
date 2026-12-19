import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useState } from "react";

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
        <Dialog.Overlay className="dialog-overlay studio-lifecycle-overlay" />
        <Dialog.Content className="dialog-card studio-lifecycle-dialog">
          <Dialog.Title className="dialog-title">Rename game</Dialog.Title>
          <Dialog.Description className="dialog-description">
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
                maxLength={120}
                value={value}
                disabled={pending}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
            {error && (
              <p className="studio-lifecycle-dialog-error" role="alert">
                {error}
              </p>
            )}
            <div className="dialog-actions">
              <Dialog.Close
                type="button"
                className="button button-secondary"
                disabled={pending}
              >
                Cancel
              </Dialog.Close>
              <button
                type="submit"
                className="button studio-preview-primary"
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
    <AlertDialog.Root
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay studio-lifecycle-overlay" />
        <AlertDialog.Content className="dialog-card studio-lifecycle-dialog">
          <AlertDialog.Title className="dialog-title">
            {target ? `Delete “${target.title}” permanently?` : "Delete game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            This permanently removes the saved draft, its named revisions, and
            generation runs or exports linked to this saved game (active
            downloads finish first). Pre-save runs, independent copies, and
            personal templates stay intact. This cannot be undone.
          </AlertDialog.Description>
          {error && (
            <p className="studio-lifecycle-dialog-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <AlertDialog.Cancel
              className="button button-secondary"
              disabled={pending}
            >
              Cancel
            </AlertDialog.Cancel>
            <button
              type="button"
              className="button button-danger"
              disabled={pending}
              onClick={onConfirm}
            >
              {pending ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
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
  return (
    <AlertDialog.Root
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay studio-lifecycle-overlay" />
        <AlertDialog.Content className="dialog-card studio-lifecycle-dialog">
          <AlertDialog.Title className="dialog-title">
            {target ? `Archive “${target.title}”?` : "Archive game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            {dirty
              ? "You have unsaved edits in this tab. Save them before archiving, or discard them and archive the last saved version."
              : isPublic
                ? "Archiving hides this game from your active list, switches its visibility to private, and revokes access to public and shared revision links. Restoring later keeps it private."
                : "Archiving hides this game from your active list. You can restore or duplicate it later from Archived."}
            {dirty && isPublic
              ? " Archiving also switches visibility to private and revokes public and shared revision links."
              : ""}
          </AlertDialog.Description>
          {error && (
            <p className="studio-lifecycle-dialog-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <AlertDialog.Cancel
              className="button button-secondary"
              disabled={pending}
            >
              Cancel
            </AlertDialog.Cancel>
            {dirty && onSaveAndArchive && (
              <button
                type="button"
                className="button studio-preview-primary"
                disabled={pending}
                onClick={onSaveAndArchive}
              >
                {pending ? "Archiving…" : "Save & archive"}
              </button>
            )}
            <button
              type="button"
              className={
                dirty ? "button button-danger" : "button studio-preview-primary"
              }
              disabled={pending}
              onClick={onArchive}
            >
              {pending
                ? "Archiving…"
                : dirty
                  ? "Discard edits & archive"
                  : "Archive game"}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
