import * as RadixDialog from "@radix-ui/react-dialog";
import {
  useRef,
  type ComponentPropsWithRef,
  type ReactElement,
  type ReactNode,
} from "react";

export { Close as DialogClose } from "@radix-ui/react-dialog";

const dialogClasses = {
  surface: "ui-dialog",
  sheet: "ui-dialog ui-dialog-sheet",
  backdrop: "ui-scrim",
  modalBackdrop: "ui-scrim ui-confirm-scrim",
  title: "ui-heading ui-dialog-title",
  description: "ui-dialog-description",
} as const;

export function dialogClassName(
  part: keyof typeof dialogClasses,
  className?: string,
): string {
  return [dialogClasses[part], className].filter(Boolean).join(" ");
}

export interface DataAttributes {
  readonly [attribute: `data-${string}`]: string | number | boolean | undefined;
}

export interface DialogSurfaceProps {
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly children?: ReactNode | undefined;
  readonly backdropProps?:
    | (ComponentPropsWithRef<typeof RadixDialog.Overlay> & DataAttributes)
    | undefined;
}

export interface DialogProps extends DialogSurfaceProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly trigger?: ReactElement | undefined;
  readonly dialogProps?:
    | (Omit<ComponentPropsWithRef<typeof RadixDialog.Content>, "children"> &
        DataAttributes)
    | undefined;
}

/** Keep the opener for controlled dialogs that open from an external button. */
export function useDialogFocus({
  onOpenAutoFocus,
  onCloseAutoFocus,
}: Pick<
  ComponentPropsWithRef<typeof RadixDialog.Content>,
  "onOpenAutoFocus" | "onCloseAutoFocus"
>) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement ? active : null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus(event: Event) {
      onCloseAutoFocus?.(event);
      if (
        !event.defaultPrevented &&
        opener.current?.isConnected &&
        opener.current !== document.body
      ) {
        opener.current.focus();
        if (document.activeElement === opener.current) event.preventDefault();
      }
    },
  };
}

export function Dialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  dialogProps = {},
  backdropProps = {},
}: DialogProps) {
  const focus = useDialogFocus(dialogProps);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger>}
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          {...backdropProps}
          className={dialogClassName("modalBackdrop", backdropProps.className)}
        />
        <RadixDialog.Content
          {...dialogProps}
          {...focus}
          className={dialogClassName("sheet", dialogProps.className)}
        >
          <RadixDialog.Title className={dialogClassName("title")}>
            {title}
          </RadixDialog.Title>
          <RadixDialog.Description className={dialogClassName("description")}>
            {description}
          </RadixDialog.Description>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function DialogActions({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return <div {...props} className={dialogActionsClassName(className)} />;
}

export function dialogActionsClassName(className?: string): string {
  return ["ui-dialog-actions", className].filter(Boolean).join(" ");
}
