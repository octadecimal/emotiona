import {
  menuClassName,
  menuDividerClassName,
  menuItemClassName,
} from "@slotbench/ui/menu";
import * as Dialog from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";

export interface ShellAccountActions {
  readonly username: string;
  readonly role: "root" | "member";
  readonly onOpenAccount: () => void;
  readonly onOpenAccounts?: (() => void) | undefined;
  readonly onSignOut: () => void;
}

export function AccountMenu({
  account,
  releaseVersion,
  open,
  onOpenChange,
  onRequestSignOut,
  triggerRef: externalTriggerRef,
}: {
  account: ShellAccountActions | undefined;
  releaseVersion: ReactNode;
  open: boolean;
  onOpenChange: (nextOpen: boolean) => void;
  onRequestSignOut: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null> | undefined;
}) {
  const internalTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = externalTriggerRef ?? internalTriggerRef;
  const [anchorStyle, setAnchorStyle] = useState<CSSProperties | undefined>();

  useLayoutEffect(() => {
    if (!open) {
      setAnchorStyle(undefined);
      return;
    }
    function position() {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setAnchorStyle(undefined);
        return;
      }
      const top = Math.max(8, Math.round(rect.bottom + 6));
      const right = Math.max(12, Math.round(window.innerWidth - rect.right));
      setAnchorStyle({ top, right });
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, { passive: true });
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position);
    };
  }, [open]);

  if (!account && !releaseVersion) return null;

  const initial = account?.username.trim().charAt(0).toUpperCase() || "A";
  const roleLabel = account?.role === "root" ? "Root account" : "Member";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="studio-shell-avatar"
        aria-label={
          account ? `Account menu (${account.username})` : "Account menu"
        }
        title={account ? account.username : "Account"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="studio-account-menu"
        onClick={() => onOpenChange(!open)}
      >
        {initial}
      </button>
      <Dialog.Root
        open={open}
        modal={false}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onOpenChange(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Content
            id="studio-account-menu"
            style={anchorStyle}
            className={menuClassName(
              "studio-preview studio-shell-account-menu",
            )}
            aria-label="Account"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              if (triggerRef.current?.isConnected) {
                event.preventDefault();
                triggerRef.current.focus();
              }
            }}
            onPointerDownOutside={(event) => {
              if (
                event.target instanceof Element &&
                (triggerRef.current?.contains(event.target) ||
                  event.target.closest("[data-studio-dialog]"))
              ) {
                event.preventDefault();
              }
            }}
            onInteractOutside={(event) => {
              if (
                event.target instanceof Element &&
                (triggerRef.current?.contains(event.target) ||
                  event.target.closest("[data-studio-dialog]"))
              ) {
                event.preventDefault();
              }
            }}
          >
            <Dialog.Title className="studio-preview-sr-only">
              Account
            </Dialog.Title>
            <div className="studio-shell-account-head">
              {account && (
                <div className="studio-shell-account-name">
                  {account.username}
                </div>
              )}
              <div className="ui-label studio-shell-account-meta">
                {account && <span>{roleLabel}</span>}
                {account && releaseVersion && (
                  <span aria-hidden="true"> · </span>
                )}
                {releaseVersion && (
                  <span className="studio-shell-account-version">
                    {releaseVersion}
                  </span>
                )}
              </div>
            </div>
            {account && (
              <>
                <div className={menuDividerClassName()} />
                <button
                  type="button"
                  className={menuItemClassName("studio-shell-menu-btn")}
                  onClick={() => {
                    onOpenChange(false);
                    account.onOpenAccount();
                  }}
                >
                  Your account
                </button>
                {account.role === "root" && account.onOpenAccounts && (
                  <button
                    type="button"
                    className={menuItemClassName("studio-shell-menu-btn")}
                    onClick={() => {
                      onOpenChange(false);
                      account.onOpenAccounts?.();
                    }}
                  >
                    Accounts
                  </button>
                )}
                <div className={menuDividerClassName()} />
                <button
                  type="button"
                  className={menuItemClassName("studio-shell-menu-btn")}
                  onClick={() => {
                    onOpenChange(false);
                    onRequestSignOut();
                  }}
                >
                  Sign out
                </button>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
