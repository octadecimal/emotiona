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
      dialogProps={{ "data-studio-dialog": "", onCloseAutoFocus }}
      backdropProps={{ "data-studio-dialog": "" }}
    />
  );
}
