import { dialogClassName } from "@slotbench/ui/dialog";
import { buttonClassName } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { Icon } from "./views";

export function AccountInspector({
  title,
  phone,
  onClose,
  trigger,
  fallbackTrigger,
  focusKey,
  children,
}: {
  title: string;
  phone: boolean;
  onClose?: (() => void) | undefined;
  trigger: RefObject<HTMLElement | null>;
  fallbackTrigger?: RefObject<HTMLElement | null>;
  focusKey?: object | null;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const interactive = onClose !== undefined;

  function restoreFocus() {
    const target = trigger.current?.isConnected
      ? trigger.current
      : fallbackTrigger?.current;
    target?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!phone && interactive) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [focusKey, interactive, phone, title]);

  if (phone) {
    return (
      <Dialog.Root
        open={interactive}
        onOpenChange={(open) => {
          if (!open) onClose?.();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay
            className={dialogClassName({
              part: "backdrop",
              className: "account-inspector-scrim",
            })}
            data-studio-dialog=""
          />
          <Dialog.Content
            className={dialogClassName({
              part: "sheet",
              className: "account-inspector-sheet",
            })}
            data-studio-dialog=""
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              restoreFocus();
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
              restoreFocus();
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
      className={buttonClassName({ icon: true })}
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
