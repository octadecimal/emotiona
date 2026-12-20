import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { Icon } from "./views";

export function AccountInspector({
  title,
  phone,
  onClose,
  trigger,
  children,
}: {
  title: string;
  phone: boolean;
  onClose?: (() => void) | undefined;
  trigger: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const interactive = onClose !== undefined;
  useEffect(() => {
    if (!phone && interactive) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [interactive, phone, title]);

  if (phone) {
    if (!interactive) return null;
    return (
      <Dialog.Root
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="ui-scrim" />
          <Dialog.Content
            className="ui-dialog ui-dialog-sheet account-inspector-sheet"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <div className="account-inspector-heading">
              <Dialog.Title className="ui-heading">{title}</Dialog.Title>
              <Dialog.Close asChild>
                <CloseInspector />
              </Dialog.Close>
            </div>
            {children}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <aside className="account-inspector" aria-label={title}>
      <div className="account-inspector-heading">
        <h2 className="ui-label" ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {onClose && (
          <CloseInspector
            onClick={() => {
              onClose();
              trigger.current?.focus();
            }}
          />
        )}
      </div>
      <div className="account-inspector-body">{children}</div>
    </aside>
  );
}

function CloseInspector(props: React.ComponentPropsWithRef<"button">) {
  return (
    <button
      className="button button-icon"
      type="button"
      aria-label="Close details"
      {...props}
    >
      <Icon size={14}>
        <path d="m6 6 12 12M18 6 6 18" />
      </Icon>
    </button>
  );
}
