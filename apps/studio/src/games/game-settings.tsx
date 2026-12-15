import { useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { GameSaveSnapshot, SaveController } from "./save-controller";
import "./game-settings.css";

type OpenGame = Extract<GameSaveSnapshot, { phase: "open" }>;
type Confirmation = {
  action: "public" | "private" | "reload" | "copy";
  contentRevision: number;
  visibilityRevision: number;
};

function canChangeSharing(state: OpenGame, next: "public" | "private") {
  return (
    !state.recovering &&
    !state.recoveryPending &&
    state.pendingVisibility === null &&
    (next === "private" ||
      (state.editable && state.contentIssue?.kind !== "content-conflict"))
  );
}

function canRecoverConflict(state: OpenGame) {
  return (
    !state.recovering &&
    (state.pendingVisibility === null ||
      (state.pendingVisibility === "public" && state.visibilityIssue === null))
  );
}

function sameRevision(state: OpenGame, confirmation: Confirmation) {
  return (
    state.game.contentRevision === confirmation.contentRevision &&
    state.game.visibilityRevision === confirmation.visibilityRevision
  );
}

export function GameSettings({
  state,
  controller,
  actionTaken,
  sessionOnly,
}: {
  state: OpenGame;
  controller: SaveController;
  actionTaken: () => void;
  sessionOnly: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [requested, setRequested] = useState<Confirmation | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const opener = useRef<Confirmation["action"] | null>(null);
  const problem = useRef<HTMLDivElement>(null);
  const confirmation =
    requested && sameRevision(state, requested) ? requested : null;
  const { contentIssue, visibilityIssue, recoveryFailure, pendingVisibility } =
    state;
  const { title, visibility } = state.game;
  const next = visibility === "public" ? "private" : "public";
  const hasContentProblem = Boolean(contentIssue || recoveryFailure);
  const warning = hasContentProblem
    ? "Not saved"
    : visibilityIssue
      ? "Check sharing"
      : null;
  const saving = state.pendingCount > 0 || state.recovering;
  const contentStatus = hasContentProblem
    ? "Not saved"
    : saving
      ? "Saving…"
      : "Saved";
  const contentLabel = sessionOnly
    ? `${state.symbolsSupported ? "Game" : "Fixed-payout game"} ${contentStatus.toLowerCase()}`
    : contentStatus;
  const sharingStatus =
    pendingVisibility &&
    (visibilityIssue?.kind === "not-saved"
      ? `Change to ${pendingVisibility} unconfirmed`
      : `Making ${pendingVisibility}…`);
  const audience = visibility === "public" ? "Public" : "Private";
  const retryable =
    contentIssue?.kind === "not-saved" || visibilityIssue?.kind === "not-saved";
  const sharingReview = visibilityIssue?.kind === "audience-review";
  const progress =
    (saving && !hasContentProblem) ||
    (pendingVisibility !== null && !visibilityIssue);
  const announcement = [
    contentLabel === "Saved" ? "Game changes saved." : contentLabel,
    `Confirmed audience is ${visibility}.`,
    sharingStatus,
  ]
    .filter(Boolean)
    .join(" ");

  useLayoutEffect(() => {
    if (confirmation) {
      cancel.current?.focus();
    } else if (opener.current) {
      const action = opener.current;
      opener.current = null;
      const replacement = close.current
        ?.closest(".game-settings-panel")
        ?.querySelector<HTMLButtonElement>(`[data-confirm="${action}"]`);
      (replacement && !replacement.disabled
        ? replacement
        : close.current
      )?.focus();
    }
  }, [confirmation, requested]);

  function changeOpen(value: boolean) {
    if (!value) {
      setRequested(null);
      opener.current = null;
    }
    setOpen(value);
  }

  function request(action: Confirmation["action"]) {
    opener.current = action;
    setRequested({
      action,
      contentRevision: state.game.contentRevision,
      visibilityRevision: state.game.visibilityRevision,
    });
  }

  function activeState() {
    const current = controller.getSnapshot();
    return current.phase === "open" &&
      current.epoch === state.epoch &&
      current.game.gameId === state.game.gameId
      ? current
      : null;
  }

  function copyConflict() {
    const current = activeState();
    if (!current || !canRecoverConflict(current)) return;
    void controller.copyConflict().then((ok) => {
      if (ok) actionTaken();
    });
  }

  function confirm() {
    const current = activeState();
    setRequested(null);
    if (!current || !confirmation || !sameRevision(current, confirmation))
      return;
    const { action } = confirmation;
    if (action === "reload") {
      if (canRecoverConflict(current)) {
        void controller.reloadLatest(true).then((ok) => {
          if (ok) actionTaken();
        });
      }
    } else if (action === "copy") {
      if (canRecoverConflict(current)) copyConflict();
    } else if (
      current.game.visibility !== action &&
      canChangeSharing(current, action)
    ) {
      controller.setVisibility(action);
    }
  }

  function acknowledgeSharing() {
    const current = activeState();
    if (
      current &&
      current.visibilityIssue === visibilityIssue &&
      current.game.visibilityRevision === state.game.visibilityRevision &&
      current.game.visibility === visibility &&
      controller.setVisibility(visibility)
    ) {
      close.current?.focus();
    }
  }

  const confirmationTitle =
    confirmation?.action === "reload"
      ? "Discard pending changes?"
      : confirmation?.action === "copy"
        ? "Save changes as a private copy?"
        : `Make game ${confirmation?.action ?? next}?`;
  const confirmationDetail =
    confirmation?.action === "reload"
      ? "Reloading replaces your pending changes with the latest saved version."
      : confirmation?.action === "copy"
        ? "The copy includes pending changes that Studio supports saving and your saved runs."
        : confirmation?.action === "public"
          ? "Signed-in members can view and copy all completed runs and future saved runs, including diagnostics and swaps. Drafts stay private. Members can open the game after your first completed run is saved."
          : "Other members will lose access to this game. Copies they already made remain independent.";
  const currentAudience =
    contentIssue?.kind === "audience-review" ? contentIssue.current : null;

  const problems = warning && (
    <div
      role="alert"
      ref={problem}
      tabIndex={-1}
      className="game-settings-problem"
    >
      {contentIssue && <p>{contentIssue.message}</p>}
      {visibilityIssue && visibilityIssue !== contentIssue && (
        <p>
          {hasContentProblem && "Sharing: "}
          {!open &&
            sharingStatus &&
            visibilityIssue.kind === "not-saved" &&
            `${sharingStatus}. `}
          {visibilityIssue.message}
        </p>
      )}
      {recoveryFailure && <p>{recoveryFailure}</p>}
      {retryable && <p>Retry save to check what reached your account.</p>}
    </div>
  );

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <button
          ref={trigger}
          type="button"
          className="game-settings-trigger"
          data-warning={warning ? true : undefined}
          aria-label={`Game settings for ${title}${warning ? `, ${warning}` : ""}`}
          title={warning ? `Game settings · ${warning}` : "Game settings"}
        >
          <span className="game-settings-icon" aria-hidden="true">
            {warning ? (
              <svg
                width="19"
                height="19"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m8 2 6.5 11.5h-13L8 2Zm0 4v3.3m0 2h.01" />
              </svg>
            ) : progress ? (
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M12 3a9 9 0 1 1-9 9" />
              </svg>
            ) : (
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              >
                <path d="m10 2-.7 3.1-2 .9-2.8-1.6-2 3.5 2.2 2.2v2.4l-2.2 2.2 2 3.5 2.8-1.6 2 .9.7 3.1h4l.7-3.1 2-.9 2.8 1.6 2-3.5-2.2-2.2v-2.4l2.2-2.2-2-3.5-2.8 1.6-2-.9L14 2z" />
                <circle cx="12" cy="11.3" r="3.2" />
              </svg>
            )}
          </span>
          <span className="game-settings-identity">
            <strong>{title}</strong>
            <span className="game-settings-caption">
              {warning ?? "Game settings"}
            </span>
          </span>
          <span className="game-settings-hint" aria-hidden="true">
            Game settings
          </span>
        </button>
      </Dialog.Trigger>
      {!open && (
        <div className="sr-only">
          <span role="status">{announcement}</span>
          {problems}
        </div>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay game-settings-overlay" />
        <Dialog.Content
          className="dialog-card game-settings-panel"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (problem.current ?? close.current)?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => {
            if (confirmation) {
              event.preventDefault();
              setRequested(null);
            }
          }}
          onInteractOutside={(event) => {
            if (confirmation) {
              event.preventDefault();
              setRequested(null);
            }
          }}
        >
          <header className="game-settings-heading">
            <Dialog.Title className="dialog-title">
              {confirmation ? confirmationTitle : "Game settings"}
            </Dialog.Title>
            {confirmation ? (
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setRequested(null)}
              >
                Back
              </button>
            ) : (
              <Dialog.Close ref={close} className="button button-quiet">
                Close
              </Dialog.Close>
            )}
          </header>
          <Dialog.Description className="game-settings-description">
            {confirmation ? confirmationDetail : title}
          </Dialog.Description>
          {confirmation ? (
            <>
              {sessionOnly &&
                (confirmation.action === "reload" ||
                  confirmation.action === "copy") && (
                  <p>
                    Continuing clears your session-only Symbol drafts and runs.
                  </p>
                )}
              <div className="dialog-actions">
                <button
                  ref={cancel}
                  type="button"
                  className="button button-secondary"
                  onClick={() => setRequested(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={confirm}
                >
                  {confirmation.action === "reload"
                    ? "Discard and reload"
                    : confirmation.action === "copy"
                      ? "Save private copy"
                      : `Make ${confirmation.action}`}
                </button>
              </div>
            </>
          ) : (
            <>
              <span role="status" className="sr-only">
                {announcement}
              </span>
              {problems}
              <section className="game-settings-section">
                <div className="game-settings-section-heading">
                  <h3>Autosave</h3>
                  <strong data-problem={hasContentProblem || undefined}>
                    {contentLabel}
                  </strong>
                </div>
                {sessionOnly && (
                  <p>Session-only symbol changes stay in this tab.</p>
                )}
                {!sessionOnly && !hasContentProblem && (
                  <p>
                    {saving
                      ? "Saving changes to your account."
                      : "Your latest changes are saved."}
                  </p>
                )}
                {contentIssue?.kind === "content-conflict" && (
                  <div className="game-settings-actions">
                    {state.pendingCount > 0 && (
                      <button
                        type="button"
                        className="button button-secondary"
                        data-confirm="copy"
                        disabled={!canRecoverConflict(state)}
                        onClick={() => {
                          if (sessionOnly) request("copy");
                          else copyConflict();
                        }}
                      >
                        Save as private copy
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-secondary"
                      data-confirm="reload"
                      disabled={!canRecoverConflict(state)}
                      onClick={() => request("reload")}
                    >
                      Reload latest
                    </button>
                  </div>
                )}
                {currentAudience && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      if (activeState())
                        controller.reviewAudience(currentAudience);
                    }}
                  >
                    Save to current {currentAudience.visibility} audience
                  </button>
                )}
                {retryable && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      if (activeState()) void controller.retry();
                    }}
                  >
                    Retry save
                  </button>
                )}
              </section>
              <section className="game-settings-section">
                <div className="game-settings-section-heading">
                  <h3>Who can open this game?</h3>
                  <strong>
                    {sharingStatus && <small>Last confirmed</small>}
                    <span>{audience}</span>
                  </strong>
                </div>
                <p>
                  {visibility === "public"
                    ? "Signed-in members can open this game after its first completed run is saved. They can view and copy completed and future saved runs, including diagnostics and swaps. Drafts stay private."
                    : "Only you can find and open this game. Copies other members already made remain independent."}
                </p>
                {sharingStatus && <p>{sharingStatus}</p>}
                {sharingReview && (
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={
                      state.recovering ||
                      state.recoveryPending ||
                      pendingVisibility !== null
                    }
                    onClick={acknowledgeSharing}
                  >
                    Keep {visibility}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary"
                  data-confirm={next}
                  disabled={!canChangeSharing(state, next)}
                  onClick={() => request(next)}
                >
                  Make {next}
                </button>
              </section>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
