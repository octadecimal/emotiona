import {
  ConfirmDialog as SharedConfirmDialog,
  type ConfirmDialogProps,
} from "@slotbench/ui/dialog";
import { useDismissable } from "./dismissal";

export function ConfirmDialog({
  open,
  onCancel,
  onCloseAutoFocus,
  ...props
}: Omit<ConfirmDialogProps, "dialogProps" | "backdropProps"> & {
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  return (
    <SharedConfirmDialog
      {...props}
      open={useDismissable(open, onCancel)}
      onCancel={onCancel}
      dialogProps={{
        "data-studio-dialog": "",
        onCloseAutoFocus(event) {
          // Studio's confirmation callers own any focus restoration.
          onCloseAutoFocus?.(event);
          event.preventDefault();
        },
      }}
      backdropProps={{ "data-studio-dialog": "" }}
    />
  );
}
