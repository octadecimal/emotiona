import { dialogClassName } from "@slotbench/ui/dialog";
import { IconButton } from "@slotbench/ui/button";
import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode, RefObject } from "react";
import { CloseIcon } from "../../stage-kit/icons";
import "./share.css";

/** A Studio dialog's window: Share, also while its contents load, and history. */
export function ShareFrame({
  content,
  heading,
  locked = false,
  onClose,
  restoreFocus,
  className = "studio-share-dialog",
  close = false,
  children,
}: {
  content: RefObject<HTMLDivElement | null>;
  heading: string;
  /** Keeps the dialog open while a request runs. */
  locked?: boolean;
  onClose: () => void;
  restoreFocus: () => void;
  /** Replaces the Share dialog's own look. */
  className?: string;
  /** Adds a Close button beside the heading. */
  close?: boolean;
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
          className={dialogClassName({ part: "modalBackdrop" })}
          data-studio-dialog=""
        />
        <Dialog.Content
          ref={content}
          className={dialogClassName({ part: "sheet", className: className })}
          data-studio-dialog=""
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            content.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            // An open release confirmation cancels only itself.
            if (
              event.target instanceof Element &&
              event.target.closest("[data-run-release]")
            )
              event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // An edit or conflict opened from here may already hold the focus.
            const { activeElement } = document;
            if (!activeElement || activeElement === document.body)
              restoreFocus();
          }}
        >
          {close ? (
            <header>
              <Dialog.Title className={dialogClassName({ part: "title" })}>
                {heading}
              </Dialog.Title>
              <IconButton
                type="button"
                label="Close"
                title="Close"
                disabled={locked}
                onClick={onClose}
              >
                <CloseIcon />
              </IconButton>
            </header>
          ) : (
            <Dialog.Title className={dialogClassName({ part: "title" })}>
              {heading}
            </Dialog.Title>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
