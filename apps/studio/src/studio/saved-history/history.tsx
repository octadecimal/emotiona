import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { createPortal } from "react-dom";
import {
  GamesError,
  isGameArchivedError,
  isGameNotFoundError,
} from "../../games/client";
import { encodeEditor, operationId } from "../../games/revision-client";
import type { LibraryClient } from "../../library/client";
import { LibraryControls } from "../../library/library";
import { useStudioValue } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import type { DraftSaveOutcome } from "../../model/registry";
import { FieldError } from "../../stage-kit/field-error";
import { DraftIcon } from "../../stage-kit/icons";
import { InspectorTabs, SegmentedPanel } from "../../stage-kit/segmented";
import type { PreviewHistoryProps } from "../host";
import type { RunHistoryProps } from "../run-history";
import {
  DraftHistorySlot,
  useDraftMenuLayout,
  useReportDraftConflict,
} from "../shell";
import {
  ShellDownIcon,
  ShellHistoryIcon,
  ShellRightIcon,
  ShellShareIcon,
} from "../shell/icons";
import { adopt } from "./compare";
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
import { RevisionCompare, RevisionList } from "./revisions-panel";
import { ShareFrame } from "./share-frame";
import "./history-dialog.css";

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
  const [dialog, setDialog] = useState<"history" | "library" | null>(null);
  const [tab, setTab] = useState<"steps" | "revisions" | "runs">("steps");
  const [runsOpened, setRunsOpened] = useState(false);
  const [runsBusy, setRunsBusy] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const dialogContent = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const historyRow = useRef<HTMLButtonElement>(null);
  const tabGame = useRef<string | undefined>(undefined);
  const showCurrentStep = useCallback((node: HTMLDivElement | null) => {
    node
      ?.querySelector('[aria-current="step"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, []);
  usePreloadShareDialog();
  const {
    phone,
    headerSaveSlot,
    shortcutSave,
    draftSaveRequest,
    share: shell,
  } = useDraftMenuLayout();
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
    show: dialog === "history",
  });
  function openDialog(
    next: "history" | "library",
    from: HTMLElement | null,
    onTab?: typeof tab,
  ) {
    // A different game starts on its draft steps; a first save keeps the tab.
    const changed = tabGame.current && tabGame.current !== gameId;
    tabGame.current = gameId;
    const target = onTab ?? (changed ? "steps" : tab);
    setTab(target);
    setRunsOpened(target === "runs");
    opener.current = from;
    setDialog(next);
  }

  function select(value: string) {
    setSelected(value);
    if (comparison?.id !== gameId) setComparison(undefined);
    setChoices([]);
    if (gameId) remember(revisionPreference(owner, gameId), value);
  }

  useReportDraftConflict(
    conflict || recoveryMode !== null,
    error,
    recoveryMode ?? undefined,
  );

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

  const rowClass = phone
    ? "ui-menu-item studio-shell-more-row"
    : "ui-menu-item studio-shell-menu-btn";
  const manageClass = phone ? `${rowClass} studio-saved-nested` : rowClass;

  function rename() {
    setDialogError("");
    setRenameOpen(true);
  }

  const unsavedManage = !saved && (
    <>
      <button type="button" className={manageClass} onClick={rename}>
        Rename
      </button>
      <button type="button" className={manageClass} disabled>
        Duplicate as new draft
      </button>
    </>
  );

  const manageSection = gameId && saved && recoveryMode === null && (
    <div
      className="studio-saved-manage-list"
      role="group"
      aria-label="Manage saved game"
    >
      <button
        type="button"
        className={manageClass}
        disabled={busy}
        onClick={rename}
      >
        Rename
      </button>
      <button
        type="button"
        className={manageClass}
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
        className={manageClass}
        disabled={busy || pending}
        onClick={() => void beginArchiveFlow()}
      >
        Archive
      </button>
      <button
        type="button"
        className={`${manageClass} studio-saved-danger-row`}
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

  const saveButton = (
    <button
      type="button"
      className="button button-secondary"
      disabled={saveDisabled}
      onClick={requestSave}
    >
      {saveLabel}
    </button>
  );

  const unsaved = (text: string) => (
    <div className="studio-history-empty">
      <p>{text}</p>
      {saveButton}
    </div>
  );

  const nameBlock =
    recoveryMode === "archived"
      ? "Restore this game to name a revision."
      : conflict
        ? "Resolve the save conflict first."
        : pending
          ? "Apply or discard the pending edit first."
          : dirty
            ? "Save your changes first."
            : "";

  const compareView = comparison && (
    <RevisionCompare
      comparison={comparison}
      current={current}
      choices={choices}
      onChoices={setChoices}
      disabled={pending || busy}
      onAdopt={() => {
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
    />
  );

  function revisionsPanel() {
    if (recoveryMode === "deleted")
      return <p>This game was deleted elsewhere.</p>;
    if (!gameId || !saved) return unsaved("Save this game to name a revision.");
    const game = gameId;
    const version = saved.version;
    return (
      <div className="studio-history-revisions">
        {comparison?.id === game && compareView}
        <form
          className="studio-history-name"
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
                  .name(game, version, revisionName, namedRetry.current.key)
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
              setRevisions(await client.list(game));
            });
          }}
        >
          <label htmlFor="studio-revision-name">Revision name</label>
          <input
            id="studio-revision-name"
            maxLength={80}
            value={revisionName}
            aria-describedby="studio-revision-reason"
            onChange={(event) => setRevisionName(event.target.value)}
          />
          <button
            type="submit"
            className="button button-secondary"
            aria-describedby="studio-revision-reason"
            disabled={busy || nameBlock !== "" || !revisionName.trim()}
          >
            Name revision
          </button>
          <div
            className={
              nameBlock ? "studio-history-reason" : "studio-history-hint"
            }
          >
            <p id="studio-revision-reason">
              {nameBlock || `Names version ${version}, the last saved draft.`}
            </p>
            {nameBlock === "Save your changes first." && saveButton}
          </div>
        </form>
        <RevisionList
          revisions={revisions}
          open={selected}
          onToggle={select}
          busy={busy}
          forkDisabled={busy || dirty || pending}
          forkName={forkTitle}
          onForkName={setForkTitle}
          comparison={comparison?.id === selected ? compareView : null}
          onCompare={(id) =>
            void doWork(async () => {
              setComparison(undefined);
              setChoices([]);
              setComparison(await client.revision(game, id));
            })
          }
          onFork={(active) =>
            void doWork(async () => {
              onOpening();
              const name =
                forkTitle.trim() || `${active.name.slice(0, 74)} copy`;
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
                game,
                active.id,
                name,
                forkRetry.current.key,
              );
              const copy = await client.load(id);
              setDialog(null);
              open(copy);
            })
          }
        />
      </div>
    );
  }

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
            onClick={(event) => {
              const from = event.currentTarget;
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
                setManual(true);
                setConflict(false);
                setStatus("Review the comparison before saving");
                openDialog("history", from, "revisions");
              });
            }}
          >
            Compare with latest saved draft
          </button>
        </div>
      )}
      {!dialog && <FieldError>{error}</FieldError>}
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
        ref={historyRow}
        type="button"
        className={rowClass}
        aria-haspopup="dialog"
        onClick={(event) => openDialog("history", event.currentTarget)}
      >
        {phone && <ShellHistoryIcon size={18} />}
        <span>Saved history</span>
        <span className="studio-shell-sp" />
        <ShellRightIcon size={14} />
      </button>
      <button
        type="button"
        className={rowClass}
        aria-haspopup="dialog"
        onClick={(event) => openDialog("library", event.currentTarget)}
      >
        {phone && <DraftIcon />}
        <span>Personal library</span>
        <span className="studio-shell-sp" />
        <ShellRightIcon size={14} />
      </button>
      {phone ? (
        (unsavedManage || manageSection) && (
          <>
            <button
              type="button"
              className={rowClass}
              aria-expanded={manageOpen}
              onClick={() => setManageOpen((open) => !open)}
            >
              <span>Manage game</span>
              <span className="studio-shell-sp" />
              {manageOpen ? (
                <ShellDownIcon size={14} />
              ) : (
                <ShellRightIcon size={14} />
              )}
            </button>
            {manageOpen && (unsavedManage || manageSection)}
          </>
        )
      ) : (
        <>
          {(unsavedManage || manageSection) && (
            <div className="ui-menu-divider" />
          )}
          {unsavedManage}
          {manageSection}
        </>
      )}

      {dialog && (
        <ShareFrame
          content={dialogContent}
          heading={dialog === "history" ? "Saved history" : "Personal library"}
          className="studio-history-dialog"
          close
          locked={busy || runsBusy || libraryBusy}
          onClose={() => setDialog(null)}
          restoreFocus={() =>
            (opener.current?.isConnected
              ? opener.current
              : historyRow.current
            )?.focus()
          }
        >
          {dialog === "library" ? (
            <div className="studio-preview studio-history-body">
              <FieldError>{error}</FieldError>
              <LibraryControls
                client={library}
                draft={draft}
                name={name}
                onBusyChange={setLibraryBusy}
                {...(saved &&
                  recoveryMode !== "deleted" && {
                    sourceGameId: saved.id,
                    onSourceGameMissing: () => {
                      saveRetry.current = null;
                      setConflict(false);
                      setRecoveryMode("deleted");
                      setDialog(null);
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
                  setDialog(null);
                  open(copy);
                }}
              />
            </div>
          ) : (
            <>
              <InspectorTabs
                ariaLabel="Saved history"
                tabsId="studio-history"
                value={tab}
                onChange={(next) => {
                  setTab(next);
                  if (next === "runs") setRunsOpened(true);
                }}
                options={[
                  { value: "steps", label: "Draft steps" },
                  { value: "revisions", label: "Revisions" },
                  { value: "runs", label: "Runs" },
                ]}
              />
              <div className="studio-preview studio-history-body">
                <FieldError>{error}</FieldError>
                <SegmentedPanel
                  tabsId="studio-history"
                  name="steps"
                  active={tab === "steps"}
                >
                  {tab === "steps" && (
                    <div ref={showCurrentStep}>
                      <DraftHistorySlot />
                    </div>
                  )}
                </SegmentedPanel>
                <SegmentedPanel
                  tabsId="studio-history"
                  name="revisions"
                  active={tab === "revisions"}
                >
                  {tab === "revisions" && revisionsPanel()}
                </SegmentedPanel>
                <SegmentedPanel
                  tabsId="studio-history"
                  name="runs"
                  active={tab === "runs"}
                >
                  {recoveryMode === "deleted" ? (
                    <p>This game was deleted elsewhere.</p>
                  ) : !gameId ? (
                    unsaved("Save this game to see its runs here.")
                  ) : (
                    runsOpened && (
                      <RunHistoryView
                        owner={owner}
                        draft={current}
                        gameId={gameId}
                        onBusyChange={setRunsBusy}
                      />
                    )
                  )}
                </SegmentedPanel>
              </div>
            </>
          )}
        </ShareFrame>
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
