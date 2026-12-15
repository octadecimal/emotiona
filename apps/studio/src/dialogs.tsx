import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import type { FormEvent } from "react";
import { ExportButton } from "./replay/replay";
import { MAX_GAME_TITLE_UNITS, validGameTitle } from "./targets/service";
import type { ReplaySource } from "./targets/service";

interface DismissibleDialog {
  onCancel: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

interface CreateGameDialogProps extends DismissibleDialog {
  onCreate: (name: string) => void;
}

export function CreateGameDialog({
  onCancel,
  onCreate,
  onCloseAutoFocus,
}: CreateGameDialogProps) {
  const [name, setName] = useState("");
  const [nameIsEmpty, setNameIsEmpty] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!validGameTitle(trimmedName)) {
      setNameIsEmpty(true);
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    onCreate(trimmedName);
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-card"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <Dialog.Title className="dialog-title">Create your game</Dialog.Title>
          <Dialog.Description className="dialog-description">
            Your game stays in this session. Reloading or closing this page
            clears it.
          </Dialog.Description>
          <form className="game-form" onSubmit={submit} noValidate>
            <div className="name-field">
              <label htmlFor="game-name">Game name</label>
              <input
                autoComplete="off"
                id="game-name"
                maxLength={MAX_GAME_TITLE_UNITS}
                required
                value={name}
                aria-invalid={nameIsEmpty}
                aria-describedby={nameIsEmpty ? "game-name-error" : undefined}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setNameIsEmpty(false);
                }}
              />
              {nameIsEmpty && (
                <p id="game-name-error" role="alert">
                  Enter a game name.
                </p>
              )}
            </div>
            <div className="dialog-actions">
              <Dialog.Close asChild>
                <button className="button button-secondary" type="button">
                  Cancel
                </button>
              </Dialog.Close>
              <button className="button button-primary" type="submit">
                Create game
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface DiscardDialogProps extends DismissibleDialog {
  action: "new" | "welcome" | "sign-out";
  gameName?: string | undefined;
  onConfirm: () => void;
  exportSource: ReplaySource | null;
}

export function DiscardDialog({
  action,
  gameName,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
  exportSource,
}: DiscardDialogProps) {
  const replacingGame = action === "new";
  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content
          className="dialog-card"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <AlertDialog.Title className="dialog-title">
            {action === "sign-out"
              ? `Discard ${gameName ?? "this game"} and sign out?`
              : "Discard this game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            {action === "sign-out"
              ? "Signing out will clear your current game from this session."
              : replacingGame
                ? "Creating a new game will discard your current game. Canceling before you create it keeps your game open."
                : "Returning to Welcome will clear your current game from this session."}
          </AlertDialog.Description>
          {exportSource && (
            <div className="discard-export">
              <p>Save the current run before leaving this game.</p>
              <ExportButton source={exportSource} />
            </div>
          )}
          <div className="dialog-actions">
            <AlertDialog.Cancel asChild>
              <button className="button button-secondary" type="button">
                Cancel
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                className="button button-danger"
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  onConfirm();
                }}
              >
                {action === "sign-out"
                  ? "Discard and sign out"
                  : replacingGame
                    ? "Discard and continue"
                    : "Discard and return"}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
