import * as AlertDialog from "@radix-ui/react-alert-dialog";
import type { ComponentPropsWithRef } from "react";
import { Button, buttonClassName } from "../button/index.ts";
import { FieldError } from "../field-error/index.ts";
import {
  DialogActions,
  useDialogFocus,
  type DataAttributes,
  type DialogSurfaceProps,
} from "./dialog.tsx";

export interface ConfirmExtraAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly tone?: "primary" | "secondary" | undefined;
}

export interface ConfirmDialogProps extends DialogSurfaceProps {
  readonly open: boolean;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly confirmTone?: "danger" | "primary" | "secondary" | undefined;
  readonly pending?: boolean | undefined;
  readonly error?: string | undefined;
  readonly extraAction?: ConfirmExtraAction | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly dialogProps?:
    | (Omit<ComponentPropsWithRef<typeof AlertDialog.Content>, "children"> &
        DataAttributes)
    | undefined;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  confirmTone = "danger",
  pending = false,
  error,
  extraAction,
  onConfirm,
  onCancel,
  children,
  dialogProps = {},
  backdropProps = {},
}: ConfirmDialogProps) {
  const focus = useDialogFocus(dialogProps);
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay
          {...backdropProps}
          className={["ui-scrim ui-confirm-scrim", backdropProps.className]
            .filter(Boolean)
            .join(" ")}
        />
        <AlertDialog.Content
          {...dialogProps}
          {...focus}
          className={["ui-dialog ui-dialog-sheet", dialogProps.className]
            .filter(Boolean)
            .join(" ")}
          onOpenAutoFocus={(event) => {
            focus.onOpenAutoFocus(event);
            if (
              pending &&
              !event.defaultPrevented &&
              event.currentTarget instanceof HTMLElement
            ) {
              event.preventDefault();
              event.currentTarget.focus();
            }
          }}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
            dialogProps.onEscapeKeyDown?.(event);
          }}
        >
          <AlertDialog.Title className="ui-heading ui-dialog-title">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="ui-dialog-description">
            {description}
          </AlertDialog.Description>
          {children}
          <FieldError>{error}</FieldError>
          <DialogActions>
            <AlertDialog.Cancel
              type="button"
              className={buttonClassName({ variant: "secondary" })}
              disabled={pending}
            >
              {cancelLabel}
            </AlertDialog.Cancel>
            {extraAction && (
              <Button
                type="button"
                variant={extraAction.tone ?? "primary"}
                disabled={pending}
                onClick={extraAction.onClick}
              >
                {extraAction.label}
              </Button>
            )}
            <Button
              type="button"
              variant={confirmTone}
              disabled={pending}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </DialogActions>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
