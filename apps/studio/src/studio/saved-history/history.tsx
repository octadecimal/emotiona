import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { createPortal } from "react-dom";
import {
  GamesError,
  isGameArchivedError,
  isGameNotFoundError,
} from "../../games/client";
import { encodeEditor, operationId } from "../../games/revision-client";
import type { LibraryClient } from "../../library/client";
import { PersonalLibrary } from "../../library/library";
import { useStudioValue } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import type { DraftSaveOutcome } from "../../model/registry";
import { FieldError } from "../../stage-kit/field-error";
import type { PreviewHistoryProps } from "../host";
import type { RunHistoryProps } from "../run-history";
import {
  DraftHistorySlot,
  useDraftMenuLayout,
  useDraftMenuOpen,
  useReportDraftConflict,
} from "../shell";
import {
  ShellHistoryIcon,
  ShellRightIcon,
  ShellShareIcon,
} from "../shell/icons";
import { adopt, groups, parts } from "./compare";
import type { Group } from "./compare";
import {
  ArchiveConfirmDialog,
  DeleteConfirmDialog,
  RenameDialog,
} from "./dialogs";
import {
  clearSavedDraftStorage,
  message,
  remember,
  revisionPreference,
} from "./helpers";
import type { Client } from "./helpers";
import type { ShareBlock } from "./share-dialog";
import { ShareDialogOnDemand, usePreloadShareDialog } from "./share-on-demand";
import { useShare } from "./use-share";
import { useDraftSaves } from "./use-draft-saves";

export function SavedHistory({
  owner,
  client,
  library,
  draft,
  saved,
  name,
  attach: attachSaved,
  onOpening,
  open,
  close,
  RunHistoryView,
}: PreviewHistoryProps<LinesDraft> & {
  owner: string;
  client: Client;
  library: LibraryClient;
  RunHistoryView: ComponentType<RunHistoryProps>;
}) {
  const [revisionName, setRevisionName] = useState("");
  const [forkTitle, setForkTitle] = useState("");
  const [choices, setChoices] = useState<Group[]>([]);
  const [show, setShow] = useState(false);
  usePreloadShareDialog();
  const {
    phone,
    headerSaveSlot,
    shortcutSave,
    draftSaveRequest,
    share: shell,
  } = useDraftMenuLayout();
  const menuOpen = useDraftMenuOpen();
  const dirty = useStudioValue(draft.dirty);
  // A share names the version it has just saved, before React renders it.
  const latestVersion = useRef(saved?.version ?? 0);
  useLayoutEffect(() => {
    latestVersion.current = saved?.version ?? 0;
  }, [saved?.version]);
  const attach: typeof attachSaved = (next) => {
    latestVersion.current = next.version;
    attachSaved(next);
  };
  const pending = useStudioValue(draft.pending);
  const history = useStudioValue(draft.history);
  const current = useStudioValue(draft.revision).value;
  const namedRetry = useRef<{ name: string; key: string } | null>(null);
  const forkRetry = useRef<{
    name: string;
    revision: string;
    key: string;
  } | null>(null);
  const {
    title,
    setTitle,
    revisions,
    setRevisions,
    selected,
    setSelected,
    comparison,
    setComparison,
    error,
    setError,
    status,
    setStatus,
    busy,
    conflict,
    setConflict,
    recoveryMode,
    setRecoveryMode,
    handleCrossTabLifecycleError,
    setManual,
    renameOpen,
    setRenameOpen,
    archivePrompt,
    setArchivePrompt,
    deleteOpen,
    setDeleteOpen,
    dialogError,
    setDialogError,
    gameId,
    saveRetry,
    stableLifecycleOpId,
    clearLifecycleRetry,
    doWork,
    inFlight,
    save,
    saveEditsAsNewGame,
    submit,
    beginArchiveFlow,
    confirmArchive,
    confirmRename,
    confirmDelete,
  } = useDraftSaves({
    owner,
    client,
    draft,
    saved,
    name,
    attach,
    close,
    dirty,
    pending,
    history,
    show: show && menuOpen,
  });
  const active = revisions.find(({ id }) => id === selected);

  function select(value: string) {
    setSelected(value);
    setComparison(undefined);
    setChoices([]);
    if (gameId) remember(revisionPreference(owner, gameId), value);
  }

  useReportDraftConflict(
    conflict || recoveryMode !== null,
    error,
    recoveryMode ?? undefined,
  );

  const currentParts = comparison ? parts(current) : null;
  const compared = comparison ? parts(comparison.value) : null;
  const saveDisabled =
    busy ||
    pending ||
    conflict ||
    recoveryMode !== null ||
    (!saved && !title.trim());
  const saveLabel = saveRetry.current ? "Retry save" : "Save draft";
  function requestSave() {
    if (saveDisabled || draft.pending.get()) return;
    draft.finishEdit();
    void doWork(save);
  }

  useLayoutEffect(() => {
    if (!shortcutSave) return;
    shortcutSave.current = requestSave;
    return () => {
      shortcutSave.current = null;
    };
  });

  const saveRequest = useRef<
    ((onReview: (gone: boolean) => void) => Promise<DraftSaveOutcome>) | null
  >(null);
  useLayoutEffect(() => {
    saveRequest.current = async (onReview) => {
      // An autosave may be in flight. Wait, then ask again with what it left.
      const running = inFlight.current;
      if (running) {
        await running;
        await new Promise((resolve) => setTimeout(resolve));
        return saveRequest.current?.(onReview) ?? "failed";
      }
      if (saved && !draft.dirty.get() && !conflict && !recoveryMode)
        return "saved";
      if (saveDisabled || draft.pending.get()) {
        onReview(recoveryMode !== null);
        return "review";
      }
      let outcome: DraftSaveOutcome = "failed";
      await doWork(async () => {
        try {
          await save();
          outcome = "saved";
        } catch (error) {
          const gone = isGameArchivedError(error) || isGameNotFoundError(error);
          if (
            gone ||
            (error instanceof GamesError &&
              error.code === "game_revision_conflict")
          ) {
            outcome = "review";
            onReview(gone);
          }
          throw error;
        }
      });
      return outcome;
    };
    if (!draftSaveRequest) return;
    draftSaveRequest.current = (onReview) =>
      saveRequest.current?.(() => onReview()) ?? Promise.resolve("failed");
    return () => {
      draftSaveRequest.current = null;
    };
  }, [
    conflict,
    doWork,
    draft,
    draftSaveRequest,
    inFlight,
    recoveryMode,
    save,
    saveDisabled,
    saved,
  ]);

  const shareOpen = shell?.open ?? false;
  const closeShare = () => shell?.setOpen(false);
  const pendingEdit = useStudioValue(draft.pendingEdit);
  const shareBlock: ShareBlock | undefined = recoveryMode
    ? { kind: recoveryMode }
    : pending
      ? { kind: "pending", edit: pendingEdit?.name }
      : saved
        ? undefined
        : { kind: "never" };
  const share = useShare({
    client,
    gameId,
    open: shareOpen,
    blocked: shareBlock !== undefined,
    latestVersion,
    dirty,
    conflicted: conflict,
    save: (onReview) =>
      saveRequest.current?.(onReview) ?? Promise.resolve("failed"),
    recover: handleCrossTabLifecycleError,
    onVersionConflict: () => setConflict(true),
    onReviewConflict: () => shell?.reviewConflict(),
    onRevisions: setRevisions,
    onClose: closeShare,
  });
  const named = share.revisions.filter(
    ({ version }) => !dirty && !conflict && version === saved?.version,
  );

  async function unblockShare(): Promise<string> {
    if (shareBlock?.kind === "pending") {
      shell?.reviewEdit();
      return "";
    }
    if (shareBlock?.kind === "never") {
      const outcome = await saveRequest.current?.(() => {});
      return outcome === "saved"
        ? ""
        : "Studio could not save this game. Try again.";
    }
    if (!gameId) return "";
    const sig = `share-restore:${gameId}`;
    try {
      await client.setArchived(gameId, false, stableLifecycleOpId(sig));
    } catch (err) {
      return handleCrossTabLifecycleError(err) && !isGameArchivedError(err)
        ? ""
        : "Studio could not restore this game. Try again.";
    }
    clearLifecycleRetry(sig);
    setRecoveryMode(null);
    setError("");
    return "";
  }
  const savedStatusText = saved
    ? recoveryMode === "archived"
      ? "Archived elsewhere"
      : recoveryMode === "deleted"
        ? "Deleted elsewhere"
        : dirty
          ? "Unsaved edits"
          : status || "Draft saved"
    : "";

  const manageSection = gameId && saved && recoveryMode === null && (
    <div
      className="studio-saved-manage-list"
      role="group"
      aria-label="Manage saved game"
    >
      <button
        type="button"
        className="ui-menu-item studio-shell-menu-btn"
        disabled={busy}
        onClick={() => {
          setDialogError("");
          setRenameOpen(true);
        }}
      >
        Rename
      </button>
      <button
        type="button"
        className="ui-menu-item studio-shell-menu-btn"
        disabled={busy || dirty || pending || conflict}
        onClick={() =>
          void doWork(async () => {
            onOpening();
            const sig = `duplicate:${gameId}`;
            const receipt = await client.duplicateGame(
              gameId,
              stableLifecycleOpId(sig),
            );
            clearLifecycleRetry(sig);
            open(await client.load(receipt.gameId));
          })
        }
      >
        Duplicate
      </button>
      {(dirty || pending) && (
        <p className="studio-saved-hint">Save changes before duplicating</p>
      )}
      <button
        type="button"
        className="ui-menu-item studio-shell-menu-btn"
        disabled={busy || pending}
        onClick={() => void beginArchiveFlow()}
      >
        Archive
      </button>
      <button
        type="button"
        className="ui-menu-item studio-shell-menu-btn studio-saved-danger-row"
        disabled={busy}
        onClick={() => {
          setDialogError("");
          setDeleteOpen(true);
        }}
      >
        Delete permanently
      </button>
    </div>
  );

  return (
    <section
      className="studio-saved-controls studio-draft-saved-section"
      aria-label="Saved draft and history"
    >
      {phone && headerSaveSlot ? (
        <>
          {createPortal(
            <button
              type="button"
              className="button button-primary studio-shell-more-save-btn"
              aria-label={saveLabel}
              disabled={saveDisabled}
              onClick={requestSave}
            >
              {saveRetry.current ? "Retry" : "Save"}
            </button>,
            headerSaveSlot,
          )}
          {saved && (
            <span className="studio-preview-sr-only" role="status">
              {savedStatusText}
            </span>
          )}
        </>
      ) : (
        <form className="studio-saved-form-compact" onSubmit={submit}>
          <button
            type="submit"
            className="ui-menu-item studio-shell-menu-btn studio-saved-menu-save"
            disabled={saveDisabled}
          >
            {saveLabel}
          </button>
          {saved && (
            <span className="studio-saved-status-inline" role="status">
              {savedStatusText}
            </span>
          )}
        </form>
      )}
      {recoveryMode === "archived" && gameId && (
        <div
          className="studio-saved-recovery"
          role="region"
          aria-label="Archived draft recovery"
        >
          <p className="studio-saved-recovery-copy">
            This game was archived in another tab. Restore it to save your
            edits, or save your edits as a new game.
          </p>
          <button
            type="button"
            className="studio-preview-primary studio-preview-full"
            disabled={busy || pending}
            onClick={() =>
              void doWork(async () => {
                const sig = `restore-save:${gameId}`;
                await client.setArchived(
                  gameId,
                  false,
                  stableLifecycleOpId(sig),
                );
                clearLifecycleRetry(sig);
                setRecoveryMode(null);
                await save();
                setStatus("Restored and saved");
              })
            }
          >
            Restore and retry save
          </button>
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            disabled={busy || pending}
            onClick={() => void doWork(saveEditsAsNewGame)}
          >
            Save edits as new game
          </button>
        </div>
      )}
      {recoveryMode === "deleted" && gameId && (
        <div
          className="studio-saved-recovery"
          role="region"
          aria-label="Deleted draft recovery"
        >
          <p className="studio-saved-recovery-copy">
            This game was deleted in another tab. Save your edits as a new game,
            or discard them and return to Studio home.
          </p>
          <button
            type="button"
            className="studio-preview-primary studio-preview-full"
            disabled={busy || pending}
            onClick={() => void doWork(saveEditsAsNewGame)}
          >
            Save as new game
          </button>
          <button
            type="button"
            className="studio-preview-outline studio-saved-danger-btn studio-preview-full"
            disabled={busy}
            onClick={() => {
              clearSavedDraftStorage(owner, gameId);
              close();
            }}
          >
            Discard and return to Studio home
          </button>
        </div>
      )}
      {conflict && gameId && recoveryMode === null && (
        <div className="studio-saved-conflict">
          <button
            type="button"
            className="studio-preview-soft studio-preview-full"
            disabled={busy || pending}
            onClick={() =>
              void doWork(async () => {
                const latest = await client.load(gameId);
                draft.markSaved(latest.value);
                attach(latest);
                setComparison({
                  id: gameId,
                  name: "latest saved draft",
                  value: latest.value,
                });
                setChoices([]);
                setShow(true);
                setManual(true);
                setConflict(false);
                setStatus("Review the comparison before saving");
              })
            }
          >
            Compare with latest saved draft
          </button>
        </div>
      )}
      <FieldError>{error}</FieldError>
      {phone && shell && (
        <button
          type="button"
          className="ui-menu-item studio-shell-more-row"
          onClick={() => shell.setOpen(true)}
        >
          <ShellShareIcon size={18} />
          <span>Share</span>
          <span className="studio-shell-sp" />
          <ShellRightIcon size={14} />
        </button>
      )}
      {shareOpen && (
        <ShareDialogOnDemand
          share={share}
          block={shareBlock}
          title={share.game?.title ?? saved?.title ?? name}
          gameId={gameId}
          owner={owner}
          matching={named.find(({ shared }) => shared) ?? named[0]}
          unsaved={dirty || conflict}
          onClose={closeShare}
          onUnblock={unblockShare}
          restoreFocus={() => shell?.returnFocus.current?.focus()}
        />
      )}
      <button
        type="button"
        className={
          phone
            ? "ui-menu-item studio-shell-more-row"
            : "ui-menu-item studio-shell-menu-btn"
        }
        aria-expanded={show}
        onClick={() => setShow((prev) => !prev)}
      >
        {phone && <ShellHistoryIcon size={18} />}
        <span>Saved history</span>
        {phone && (
          <>
            <span className="studio-shell-sp" />
            <ShellRightIcon size={14} />
          </>
        )}
      </button>
      {!phone && !saved && (
        <>
          <button
            type="button"
            className="ui-menu-item studio-shell-menu-btn"
            onClick={() => {
              setDialogError("");
              setRenameOpen(true);
            }}
          >
            Rename
          </button>
          <button
            type="button"
            className="ui-menu-item studio-shell-menu-btn"
            disabled
          >
            Duplicate as new draft
          </button>
        </>
      )}
      {!phone && manageSection}

      {show && (
        <div className="studio-saved-history studio-saved-history-drawer">
          {!saved && (
            <label className="studio-saved-draft-name">
              Draft name
              <input
                maxLength={80}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
          )}
          <DraftHistorySlot />
          {gameId && (
            <button
              type="button"
              className="studio-preview-outline"
              disabled={busy || pending || dirty}
              onClick={close}
            >
              Open another Lines draft
            </button>
          )}
          {phone && manageSection}
          <PersonalLibrary
            client={library}
            draft={draft}
            name={name}
            {...(saved &&
              recoveryMode !== "deleted" && {
                sourceGameId: saved.id,
                onSourceGameMissing: () => {
                  saveRetry.current = null;
                  setConflict(false);
                  setRecoveryMode("deleted");
                },
              })}
            onOpening={onOpening}
            open={async (id) => {
              const copy = await client.load(id);
              draft.finishEdit();
              if (draft.dirty.get() || draft.pending.get())
                throw new Error(
                  "Your copy was created. Save your changes, then open the copy.",
                );
              open(copy);
            }}
          />
          {gameId && saved && recoveryMode !== "deleted" && (
            <>
              <h2>Named revisions</h2>
              <form
                className="studio-saved-controls"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (draft.dirty.get() || draft.pending.get()) return;
                  void doWork(async () => {
                    if (namedRetry.current?.name !== revisionName)
                      namedRetry.current = {
                        name: revisionName,
                        key: operationId(),
                      };
                    select(
                      await client
                        .name(
                          gameId,
                          saved.version,
                          revisionName,
                          namedRetry.current.key,
                        )
                        .catch((err: unknown) => {
                          if (
                            err instanceof GamesError &&
                            err.code === "game_revision_conflict"
                          ) {
                            namedRetry.current = null;
                            setConflict(true);
                          }
                          throw err;
                        }),
                    );
                    namedRetry.current = null;
                    setRevisionName("");
                    setRevisions(await client.list(gameId));
                  });
                }}
              >
                <label>
                  Revision name
                  <input
                    maxLength={80}
                    value={revisionName}
                    onChange={(event) => setRevisionName(event.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    dirty ||
                    pending ||
                    conflict ||
                    recoveryMode !== null ||
                    !revisionName.trim()
                  }
                >
                  Name revision
                </button>
              </form>
              {revisions.length > 0 && (
                <label>
                  Revision
                  <select
                    value={selected}
                    onChange={(event) => select(event.target.value)}
                  >
                    <option value="">Choose a revision</option>
                    {revisions.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {active && (
                <div className="studio-saved-controls">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void doWork(async () => {
                        setComparison(undefined);
                        setChoices([]);
                        setComparison(await client.revision(gameId, active.id));
                      })
                    }
                  >
                    Compare with current draft
                  </button>
                  <label>
                    Fork name
                    <input
                      maxLength={80}
                      placeholder={`${active.name} copy`}
                      value={forkTitle}
                      onChange={(event) => setForkTitle(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || dirty || pending}
                    onClick={() =>
                      void doWork(async () => {
                        onOpening();
                        const name =
                          forkTitle.trim() ||
                          `${active.name.slice(0, 74)} copy`;
                        if (
                          forkRetry.current?.revision !== active.id ||
                          forkRetry.current.name !== name
                        )
                          forkRetry.current = {
                            name,
                            revision: active.id,
                            key: operationId(),
                          };
                        const id = await client.copy(
                          gameId,
                          active.id,
                          name,
                          forkRetry.current.key,
                        );
                        open(await client.load(id));
                      })
                    }
                  >
                    Fork revision
                  </button>
                </div>
              )}
              {comparison && compared && currentParts && (
                <fieldset>
                  <legend>Compare {comparison.name} with current draft</legend>
                  {groups.map(({ label, key }) => {
                    const changed =
                      encodeEditor(currentParts[key]) !==
                        encodeEditor(compared[key]) ||
                      (key === "features" &&
                        (currentParts.payouts.autoFreeSpinsWinRules !==
                          compared.payouts.autoFreeSpinsWinRules ||
                          currentParts.payouts.autoHoldSpinWinRules !==
                            compared.payouts.autoHoldSpinWinRules ||
                          currentParts.payouts.autoGridEffectsWinRules !==
                            compared.payouts.autoGridEffectsWinRules));
                    const name =
                      key === "features" &&
                      (currentParts.features.holdSpin ||
                        compared.features.holdSpin ||
                        currentParts.features.gridEffects ||
                        compared.features.gridEffects ||
                        currentParts.features.wagerModes?.length ||
                        compared.features.wagerModes?.length)
                        ? currentParts.features.freeSpins ||
                          compared.features.freeSpins ||
                          currentParts.features.holdSpin ||
                          compared.features.holdSpin ||
                          currentParts.features.wagerModes?.length ||
                          compared.features.wagerModes?.length
                          ? "Features"
                          : "Grid Effects"
                        : label;
                    return (
                      <label key={key}>
                        <input
                          type="checkbox"
                          disabled={!changed}
                          checked={changed && choices.includes(key)}
                          onChange={(event) =>
                            setChoices(
                              event.target.checked
                                ? [...choices, key]
                                : choices.filter((item) => item !== key),
                            )
                          }
                        />
                        {name} · {changed ? "Changed" : "Same"}
                      </label>
                    );
                  })}
                  {choices.includes("presentation") && (
                    <p>Includes custom artwork and the visual theme.</p>
                  )}
                  {choices.includes("targets") && (
                    <p>
                      The adopted threshold uses this draft’s maximum return
                      policy.
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={pending || busy || !choices.length}
                    onClick={() => {
                      setError("");
                      try {
                        draft.edit(`Adopt from ${comparison.name}`, (value) =>
                          adopt(value, comparison.value, choices),
                        );
                        setChoices([]);
                      } catch (err) {
                        setError(message(err));
                      }
                    }}
                  >
                    Adopt selected changes
                  </button>
                </fieldset>
              )}
              <RunHistoryView owner={owner} draft={current} gameId={gameId} />
            </>
          )}
        </div>
      )}

      <RenameDialog
        open={renameOpen}
        initialTitle={saved ? saved.title : title}
        pending={busy}
        error={dialogError}
        onOpenChange={(nextOpen) => {
          setRenameOpen(nextOpen);
          if (!nextOpen) setDialogError("");
        }}
        onConfirm={(nextTitle) => {
          if (saved) {
            void confirmRename(nextTitle);
          } else {
            setTitle(nextTitle);
            setRenameOpen(false);
          }
        }}
      />
      {saved && (
        <>
          <ArchiveConfirmDialog
            target={
              archivePrompt ? { gameId: saved.id, title: saved.title } : null
            }
            dirty={archivePrompt?.dirty ?? false}
            isPublic={archivePrompt?.isPublic ?? false}
            pending={busy}
            error={dialogError}
            onCancel={() => {
              setArchivePrompt(null);
              setDialogError("");
            }}
            onArchive={() => void confirmArchive(false)}
            onSaveAndArchive={() => void confirmArchive(true)}
          />
          <DeleteConfirmDialog
            target={
              deleteOpen ? { gameId: saved.id, title: saved.title } : null
            }
            pending={busy}
            error={dialogError}
            onCancel={() => {
              setDeleteOpen(false);
              setDialogError("");
            }}
            onConfirm={() => void confirmDelete()}
          />
        </>
      )}
    </section>
  );
}
