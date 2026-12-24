import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode, RefObject } from "react";
import "./share.css";

/** The Share dialog's window, also shown while its contents load. */
export function ShareFrame({
  content,
  heading,
  locked = false,
  onClose,
  restoreFocus,
  children,
}: {
  content: RefObject<HTMLDivElement | null>;
  heading: string;
  /** Keeps the dialog open while a request runs. */
  locked?: boolean;
  onClose: () => void;
  restoreFocus: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className="ui-scrim ui-confirm-scrim"
          data-studio-dialog=""
        />
        <Dialog.Content
          ref={content}
          className="ui-dialog ui-dialog-sheet studio-share-dialog"
          data-studio-dialog=""
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // An edit or conflict opened from here may already hold the focus.
            const { activeElement } = document;
            if (!activeElement || activeElement === document.body)
              restoreFocus();
          }}
        >
          <Dialog.Title className="ui-heading ui-dialog-title">
            {heading}
          </Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
