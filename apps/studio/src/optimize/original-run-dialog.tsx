import * as AlertDialog from "@radix-ui/react-alert-dialog";

interface OriginalRunDialogProps {
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

export function OriginalRunDialog({
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: OriginalRunDialogProps) {
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          className="dialog-card"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <AlertDialog.Title className="dialog-title">
            Search from the original run?
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            Search uses the original odds and quotas. Your seed swaps stay on
            this run. Any variant starts without swaps.
          </AlertDialog.Description>
          <div className="dialog-actions">
            <AlertDialog.Cancel asChild>
              <button className="button button-secondary" type="button">
                Cancel
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                className="button button-primary"
                type="button"
                onClick={onConfirm}
              >
                Use original run for search
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
