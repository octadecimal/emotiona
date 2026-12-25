import * as AlertDialog from "@radix-ui/react-alert-dialog";
import type { ReactNode } from "react";
import { FieldError } from "./field-error";
import { useDismissable } from "./dismissal";

export interface ConfirmExtraAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly tone?: "primary" | "secondary" | undefined;
}

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly confirmTone?: "danger" | "primary" | "secondary" | undefined;
  readonly pending?: boolean | undefined;
  readonly error?: string | undefined;
  readonly extraAction?: ConfirmExtraAction | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
  readonly dataAttributes?: Readonly<Record<string, string>> | undefined;
  readonly children?: ReactNode | undefined;
}

function buttonToneClass(tone: "danger" | "primary" | "secondary"): string {
  if (tone === "primary") return "button button-primary";
  if (tone === "secondary") return "button button-secondary";
  return "button button-danger";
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
  onCloseAutoFocus,
  dataAttributes,
  children,
}: ConfirmDialogProps) {
  return (
    <AlertDialog.Root
      open={useDismissable(open, onCancel)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay
          className="ui-scrim ui-confirm-scrim"
          data-studio-dialog=""
        />
        <AlertDialog.Content
          className="ui-dialog ui-dialog-sheet"
          data-studio-dialog=""
          {...dataAttributes}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault();
          }}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
        >
          <AlertDialog.Title className="ui-heading ui-dialog-title">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description className="ui-dialog-description">
            {description}
          </AlertDialog.Description>
          {children}
          {error && <FieldError>{error}</FieldError>}
          <div className="ui-dialog-actions">
            <AlertDialog.Cancel
              type="button"
              className="button button-secondary"
              disabled={pending}
            >
              {cancelLabel}
            </AlertDialog.Cancel>
            {extraAction && (
              <button
                type="button"
                className={buttonToneClass(extraAction.tone ?? "primary")}
                disabled={pending}
                onClick={extraAction.onClick}
              >
                {extraAction.label}
              </button>
            )}
            <button
              type="button"
              className={buttonToneClass(confirmTone)}
              disabled={pending}
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
