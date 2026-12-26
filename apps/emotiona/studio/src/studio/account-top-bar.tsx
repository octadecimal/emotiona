import { chipClassName, dotClassName } from "@slotbench/ui/chip";
import { IconButton } from "@slotbench/ui/button";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { AccountMenu } from "./shell/account-menu";
import type { ShellAccountActions } from "./shell/account-menu";
import { JumpButton } from "./shell/jump-button";
import { StudioHome } from "./shell/studio-home";
import { useStudioShortcuts } from "./shell/use-shortcuts";
import { TourHostContext, useTourHost } from "../stage-kit/signals";
import { WorkflowHelp } from "./workflow-help";
import "./account-top-bar.css";

export interface AccountGameContext {
  name: string;
  saveLabel: string;
  saveAttention: boolean;
  /** Set while an edit is unapplied, so no tour can start. */
  tourBlockedMessage?: string;
  openJump?: (trigger: Element | null, onBack: () => void) => void;
  onRequestSignOut: (returnFocus?: HTMLElement | null) => void;
}

export function AccountTopBar({
  game,
  account,
  phone,
  releaseVersion,
  onRequestSignOut,
  onBack,
  onGoToWelcome,
}: {
  game: AccountGameContext | undefined;
  account: ShellAccountActions;
  phone: boolean;
  releaseVersion: ReactNode;
  onRequestSignOut: (returnFocus?: HTMLElement | null) => void;
  onBack: () => void;
  onGoToWelcome: () => void;
}) {
  const tourHost = useTourHost();
  const accountButton = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const openJump = game?.openJump;
  useStudioShortcuts(Boolean(openJump) && !menuOpen, {
    jump: () => openJump?.(document.activeElement, onBack),
  });
  return (
    <header className={phone ? "studio-shell-ptop" : "studio-shell-top"}>
      {phone && (
        <IconButton type="button" label="Back to Studio" onClick={onBack}>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M19 12H5m7-7-7 7 7 7" />
          </svg>
        </IconButton>
      )}
      {(!phone || !game) && <StudioHome onGoToWelcome={onGoToWelcome} />}
      {game &&
        (phone ? (
          <div className="studio-shell-ptop-title">
            <div className="studio-shell-ptop-name">{game.name}</div>
            <div
              className={`ui-label studio-shell-ptop-state${game.saveAttention ? " is-warn" : ""}`}
            >
              {game.saveLabel}
            </div>
          </div>
        ) : (
          <>
            <div className="studio-shell-sep" aria-hidden="true" />
            <span className="studio-shell-gsw">
              <span className="studio-shell-gsw-name">{game.name}</span>
            </span>
            <span
              className={chipClassName({
                variant: game.saveAttention ? "attention" : "neutral",
                className: "studio-shell-save-chip",
              })}
            >
              <span className={dotClassName()} aria-hidden="true" />
              {game.saveLabel}
            </span>
          </>
        ))}
      {/* On a phone the game's name takes the room itself. */}
      {(!phone || !game) && <div className="studio-shell-sp" />}
      {openJump && (
        <JumpButton
          phone={phone}
          onClick={(event) => openJump(event.currentTarget, onBack)}
        />
      )}
      <TourHostContext.Provider
        value={
          tourHost && {
            ...tourHost,
            startTour: (id) => {
              onBack();
              tourHost.startTour(id);
            },
          }
        }
      >
        <WorkflowHelp
          phone={phone}
          pendingBlocked={game?.tourBlockedMessage !== undefined}
          pendingMessage={game?.tourBlockedMessage}
        />
      </TourHostContext.Provider>
      <AccountMenu
        account={account}
        releaseVersion={releaseVersion}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        triggerRef={accountButton}
        onRequestSignOut={() => onRequestSignOut(accountButton.current)}
      />
    </header>
  );
}
