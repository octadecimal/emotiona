import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ComponentType, FormEvent } from "react";
import {
  GamesError,
  isGameArchivedError,
  isGameNotFoundError,
  isSessionFailure,
} from "../games/client";
import type { GameCounts, GameCursor, OwnedEntry } from "../games/client";
import { createLibraryClient } from "../library/client";
import type { LibraryClient } from "../library/client";
import { PersonalLibrary } from "../library/library";
import { copyReferencedAssetsOrStrip } from "../stage-kit/asset-client";
import { activeCells, isActive } from "../round-contract/topology";
import { validGameId } from "../games/ids";
import { useStudioValue } from "../model/draft";
import type {
  ArchivedDraftInfo,
  PreviewHistoryProps,
  PreviewPersistence,
} from "./host";
import {
  activeLines,
  decodeLinesDraft,
  draftDimensions,
  sameDimensions,
  withoutFreeSpins,
  withoutGridEffects,
  withoutHoldSpin,
} from "../model/lines-draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  ArchivedGame,
  createRevisionClient,
  encodeEditor,
  LegacyGame,
  operationId,
} from "../games/revision-client";
import type { Revision } from "../games/revision-client";
import { RunHistory } from "./run-history";
import type { RunHistoryProps } from "./run-history";
import { DraftHistorySlot, useReportDraftConflict } from "./shell";
import {
  extractDraftAssetIds,
  stripMissingAssetRefs,
} from "../model/theme-kit";
import { cleanupOrphanedWagerModes } from "../model/wager-modes";
import "./saved-history.css";

type Client = ReturnType<typeof createRevisionClient>;
type PreviewOpen = (saved: Awaited<ReturnType<Client["load"]>>) => void;

const savedDates = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function formatTimestamp(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0)
    return null;
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return {
    iso: date.toISOString(),
    label: savedDates.format(date),
  };
}

function message(error: unknown) {
  if (error instanceof GamesError && error.code === "game_revision_conflict")
    return "A newer draft was saved elsewhere. Your edits are still in this tab.";
  return error instanceof Error
    ? error.message
    : "Studio could not finish the request.";
}

function revisionPreference(owner: string, game: string) {
  return `emotiona:studio:revision:${owner}:${game}`;
}

export function clearSavedDraftStorage(owner: string, gameId: string) {
  const previewKey = `emotiona:studio-preview:${owner}`;
  try {
    localStorage.removeItem(revisionPreference(owner, gameId));
    localStorage.removeItem(`${previewKey}:stage:${gameId}`);
    localStorage.removeItem(`${previewKey}:selection:${gameId}`);
  } catch {
    /* Ignore blocked browser storage. */
  }
  try {
    sessionStorage.removeItem(`${previewKey}:stage:${gameId}`);
  } catch {
    /* Ignore blocked browser storage. */
  }
}

export function dedupeOwnedGames(
  existing: readonly OwnedEntry[],
  incoming: readonly OwnedEntry[],
): OwnedEntry[] {
  const seen = new Set(existing.map((entry) => entry.gameId));
  const merged = [...existing];
  for (const entry of incoming) {
    if (!seen.has(entry.gameId)) {
      seen.add(entry.gameId);
      merged.push(entry);
    }
  }
  return merged;
}

function remembered(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function remember(key: string, id: string) {
  try {
    localStorage.setItem(key, id);
  } catch {
    /* The current tab can still select revisions. */
  }
}

function sharedLink(game: string, revision: string) {
  const url = new URL("/", window.location.origin);
  url.searchParams.set("studio-share", game);
  url.searchParams.set("revision", revision);
  return url.href;
}

function RenameDialog({
  open,
  initialTitle,
  pending,
  error,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  initialTitle: string;
  pending: boolean;
  error: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (nextTitle: string) => void;
}) {
  const [value, setValue] = useState(initialTitle);
  const trimmed = value.trim();

  useEffect(() => {
    if (open) setValue(initialTitle);
  }, [open, initialTitle]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay studio-lifecycle-overlay" />
        <Dialog.Content className="dialog-card studio-lifecycle-dialog">
          <Dialog.Title className="dialog-title">Rename game</Dialog.Title>
          <Dialog.Description className="dialog-description">
            Choose a new title for this saved game.
          </Dialog.Description>
          <form
            className="studio-lifecycle-dialog-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!trimmed || pending) return;
              onConfirm(trimmed);
            }}
          >
            <label className="studio-lifecycle-field">
              Game name
              <input
                maxLength={120}
                value={value}
                disabled={pending}
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
            {error && (
              <p className="studio-lifecycle-dialog-error" role="alert">
                {error}
              </p>
            )}
            <div className="dialog-actions">
              <Dialog.Close
                type="button"
                className="button button-secondary"
                disabled={pending}
              >
                Cancel
              </Dialog.Close>
              <button
                type="submit"
                className="button studio-preview-primary"
                disabled={!trimmed || pending}
              >
                {pending ? "Saving…" : "Save name"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DeleteConfirmDialog({
  target,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  target: { readonly gameId: string; readonly title: string } | null;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay studio-lifecycle-overlay" />
        <AlertDialog.Content className="dialog-card studio-lifecycle-dialog">
          <AlertDialog.Title className="dialog-title">
            {target ? `Delete “${target.title}” permanently?` : "Delete game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            This permanently removes the saved draft, its named revisions, and
            generation runs or exports linked to this saved game (active
            downloads finish first). Pre-save runs, independent copies, and
            personal templates stay intact. This cannot be undone.
          </AlertDialog.Description>
          {error && (
            <p className="studio-lifecycle-dialog-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <AlertDialog.Cancel
              className="button button-secondary"
              disabled={pending}
            >
              Cancel
            </AlertDialog.Cancel>
            <button
              type="button"
              className="button button-danger"
              disabled={pending}
              onClick={onConfirm}
            >
              {pending ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function ArchiveConfirmDialog({
  target,
  dirty,
  isPublic,
  pending,
  error,
  onCancel,
  onArchive,
  onSaveAndArchive,
}: {
  target: { readonly gameId: string; readonly title: string } | null;
  dirty: boolean;
  isPublic: boolean;
  pending: boolean;
  error: string;
  onCancel: () => void;
  onArchive: () => void;
  onSaveAndArchive?: () => void;
}) {
  return (
    <AlertDialog.Root
      open={target !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay studio-lifecycle-overlay" />
        <AlertDialog.Content className="dialog-card studio-lifecycle-dialog">
          <AlertDialog.Title className="dialog-title">
            {target ? `Archive “${target.title}”?` : "Archive game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            {dirty
              ? "You have unsaved edits in this tab. Save them before archiving, or discard them and archive the last saved version."
              : isPublic
                ? "Archiving hides this game from your active list, switches its visibility to private, and revokes access to public and shared revision links. Restoring later keeps it private."
                : "Archiving hides this game from your active list. You can restore or duplicate it later from Archived."}
            {dirty && isPublic
              ? " Archiving also switches visibility to private and revokes public and shared revision links."
              : ""}
          </AlertDialog.Description>
          {error && (
            <p className="studio-lifecycle-dialog-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <AlertDialog.Cancel
              className="button button-secondary"
              disabled={pending}
            >
              Cancel
            </AlertDialog.Cancel>
            {dirty && onSaveAndArchive && (
              <button
                type="button"
                className="button studio-preview-primary"
                disabled={pending}
                onClick={onSaveAndArchive}
              >
                {pending ? "Archiving…" : "Save & archive"}
              </button>
            )}
            <button
              type="button"
              className={
                dirty ? "button button-danger" : "button studio-preview-primary"
              }
              disabled={pending}
              onClick={onArchive}
            >
              {pending
                ? "Archiving…"
                : dirty
                  ? "Discard edits & archive"
                  : "Archive game"}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function SavedChooser({
  owner,
  client,
  library,
  open,
  archivedDeepLink = null,
  onClearArchivedDeepLink,
}: {
  owner: string;
  client: Client;
  library: LibraryClient;
  open: PreviewOpen;
  archivedDeepLink?: ArchivedDraftInfo | null;
  onClearArchivedDeepLink?: () => void;
}) {
  const [scope, setScope] = useState<"owned" | "archived">("owned");
  const [loadedScope, setLoadedScope] = useState<"owned" | "archived">("owned");
  const [search, setSearch] = useState("");
  const [games, setGames] = useState<OwnedEntry[]>([]);
  const [counts, setCounts] = useState<GameCounts | null>(null);
  const [next, setNext] = useState<GameCursor>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [sharedTitle, setSharedTitle] = useState("");
  const [renameTarget, setRenameTarget] = useState<OwnedEntry | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<OwnedEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    readonly gameId: string;
    readonly title: string;
    readonly fromDeepLink?: boolean;
  } | null>(null);
  const [dialogError, setDialogError] = useState("");
  const sharedCopy = useRef<{ title: string; key: string } | null>(null);
  const opRetry = useRef<{ signature: string; key: string } | null>(null);
  const querySeqRef = useRef(0);
  const moreAbortRef = useRef<AbortController | null>(null);
  const query = new URLSearchParams(window.location.search);
  const sharedGame = query.get("studio-share");
  const sharedRevision = query.get("revision");

  function stableOpId(signature: string) {
    if (opRetry.current?.signature !== signature) {
      opRetry.current = { signature, key: operationId() };
    }
    return opRetry.current.key;
  }

  function clearOpRetry(signature?: string) {
    if (!signature || opRetry.current?.signature === signature) {
      opRetry.current = null;
    }
  }

  useEffect(() => {
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    setLoadingMore(false);
    const seq = ++querySeqRef.current;
    const abort = new AbortController();
    const trimmed = search.trim();
    const delay = trimmed ? 150 : 0;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void client
        .listGames(scope, trimmed ? { search: trimmed } : {}, abort.signal)
        .then(
          (page) => {
            if (abort.signal.aborted || seq !== querySeqRef.current) return;
            setLoadedScope(scope);
            setGames(page.games);
            setNext(page.next ?? undefined);
            setCounts(page.counts);
            setError("");
            setLoading(false);
          },
          (err: unknown) => {
            if (abort.signal.aborted || seq !== querySeqRef.current) return;
            setError(message(err));
            setLoading(false);
          },
        );
    }, delay);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [client, scope, search, reloadToken]);

  useEffect(
    () => () => {
      moreAbortRef.current?.abort();
      moreAbortRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!validGameId(sharedGame) || !validGameId(sharedRevision)) return;
    const abort = new AbortController();
    void client.revision(sharedGame, sharedRevision, abort.signal).then(
      (revision) => setSharedTitle(revision.name),
      (err: unknown) => {
        if (!abort.signal.aborted) setError(message(err));
      },
    );
    return () => abort.abort();
  }, [client, sharedGame, sharedRevision]);

  async function action(work: () => Promise<void>) {
    setPending(true);
    setError("");
    setStatus("");
    try {
      await work();
    } catch (err) {
      setError(message(err));
    } finally {
      setPending(false);
    }
  }

  async function openById(gameId: string) {
    try {
      open(await client.load(gameId));
    } catch (err) {
      if (err instanceof ArchivedGame) {
        setReloadToken((n) => n + 1);
      }
      throw err;
    }
  }

  async function runArchive(game: OwnedEntry) {
    const sig = `archive:${game.gameId}`;
    setPending(true);
    setDialogError("");
    setError("");
    setStatus("");
    try {
      await client.setArchived(game.gameId, true, stableOpId(sig));
      clearOpRetry(sig);
      setArchiveTarget(null);
      setGames((prev) => prev.filter((item) => item.gameId !== game.gameId));
      setCounts((prev) =>
        prev
          ? {
              active: Math.max(0, prev.active - 1),
              archived: prev.archived + 1,
            }
          : prev,
      );
      setStatus(`Archived “${game.title}”.`);
    } catch (err) {
      if (archiveTarget) setDialogError(message(err));
      else setError(message(err));
    } finally {
      setPending(false);
    }
  }

  async function runRename(game: OwnedEntry, nextTitle: string) {
    const sig = `rename:${game.gameId}:${nextTitle}`;
    setPending(true);
    setDialogError("");
    setError("");
    setStatus("");
    try {
      const receipt = await client.renameGame(
        game.gameId,
        nextTitle,
        stableOpId(sig),
      );
      clearOpRetry(sig);
      setRenameTarget(null);
      setGames((prev) =>
        prev.map((item) =>
          item.gameId === game.gameId
            ? {
                ...item,
                title: receipt.title,
                savedAt: receipt.savedAt,
              }
            : item,
        ),
      );
      setStatus(`Renamed to “${receipt.title}”.`);
    } catch (err) {
      setDialogError(message(err));
    } finally {
      setPending(false);
    }
  }

  async function runDelete(target: {
    readonly gameId: string;
    readonly title: string;
    readonly fromDeepLink?: boolean;
  }) {
    const sig = `delete:${target.gameId}`;
    setPending(true);
    setDialogError("");
    setError("");
    setStatus("");
    try {
      await client.deleteGame(target.gameId, stableOpId(sig));
      clearOpRetry(sig);
      clearSavedDraftStorage(owner, target.gameId);
      setDeleteTarget(null);
      if (target.fromDeepLink || archivedDeepLink?.gameId === target.gameId) {
        onClearArchivedDeepLink?.();
      }
      setGames((prev) => prev.filter((item) => item.gameId !== target.gameId));
      setReloadToken((n) => n + 1);
      setStatus(`Deleted “${target.title}”.`);
    } catch (err) {
      setDialogError(message(err));
    } finally {
      setPending(false);
    }
  }

  const totalGames = (counts?.active ?? 0) + (counts?.archived ?? 0);
  const scopeStale = loadedScope !== scope;
  const rowsBlocked = pending || loading || scopeStale;
  const showBrowser =
    totalGames > 0 || games.length > 0 || search.trim() !== "";
  const deepLinkTimestamp = archivedDeepLink
    ? formatTimestamp(archivedDeepLink.archivedAt)
    : null;

  return (
    <section
      className="studio-saved-controls studio-saved-browser"
      aria-label="Saved Lines drafts"
    >
      {validGameId(sharedGame) &&
        validGameId(sharedRevision) &&
        sharedTitle && (
          <div className="studio-saved-banner">
            <p>Shared revision · {sharedTitle}</p>
            <button
              type="button"
              className="studio-preview-soft"
              disabled={pending}
              onClick={() =>
                void action(async () => {
                  sharedCopy.current ??= {
                    title: sharedTitle,
                    key: operationId(),
                  };
                  const id = await client.copy(
                    sharedGame,
                    sharedRevision,
                    sharedCopy.current.title,
                    sharedCopy.current.key,
                  );
                  const saved = await client.load(id);
                  const url = new URL(window.location.href);
                  url.searchParams.delete("studio-share");
                  url.searchParams.delete("revision");
                  window.history.replaceState(window.history.state, "", url);
                  open(saved);
                })
              }
            >
              Copy shared revision
            </button>
          </div>
        )}

      {archivedDeepLink && (
        <div
          className="studio-saved-recovery-card"
          role="region"
          aria-label="Archived saved game"
        >
          <div className="studio-saved-recovery-head">
            <span className="studio-saved-row-title">
              {archivedDeepLink.title}
            </span>
            <span className="studio-saved-badge studio-saved-badge-archived">
              Archived
            </span>
            <span className="studio-saved-badge">
              {archivedDeepLink.hasStudioDraft ? "Lines" : "No Studio draft"}
            </span>
            {deepLinkTimestamp && (
              <span className="studio-saved-time">
                Archived{" "}
                <time dateTime={deepLinkTimestamp.iso}>
                  {deepLinkTimestamp.label}
                </time>
              </span>
            )}
          </div>
          <p className="studio-saved-recovery-copy">
            {archivedDeepLink.hasStudioDraft
              ? "This saved game is archived and cannot be edited until restored. Restore it to open, duplicate it as a new active game, or delete it permanently."
              : "This saved game is archived and has no Studio draft, so it can't be opened. You can restore it, duplicate it or delete it permanently."}
          </p>
          <div className="studio-saved-row-actions">
            <button
              type="button"
              className="studio-preview-primary"
              disabled={pending}
              onClick={() =>
                void action(async () => {
                  const { gameId, title, hasStudioDraft } = archivedDeepLink;
                  const sig = `${hasStudioDraft ? "restore-open" : "restore"}:${gameId}`;
                  await client.setArchived(gameId, false, stableOpId(sig));
                  clearOpRetry(sig);
                  onClearArchivedDeepLink?.();
                  if (hasStudioDraft) return openById(gameId);
                  setReloadToken((n) => n + 1);
                  setStatus(`Restored “${title}” to Active.`);
                })
              }
            >
              {archivedDeepLink.hasStudioDraft ? "Restore & Open" : "Restore"}
            </button>
            <button
              type="button"
              className="studio-preview-soft"
              disabled={pending}
              onClick={() =>
                void action(async () => {
                  const sig = `duplicate-open:${archivedDeepLink.gameId}`;
                  const receipt = await client.duplicateGame(
                    archivedDeepLink.gameId,
                    stableOpId(sig),
                  );
                  clearOpRetry(sig);
                  onClearArchivedDeepLink?.();
                  if (receipt.hasStudioDraft) return openById(receipt.gameId);
                  setReloadToken((n) => n + 1);
                  setStatus(`Duplicated “${receipt.title}”.`);
                })
              }
            >
              Duplicate
            </button>
            <button
              type="button"
              className="studio-preview-outline studio-saved-danger-btn"
              disabled={pending}
              onClick={() => {
                setDialogError("");
                setDeleteTarget({
                  gameId: archivedDeepLink.gameId,
                  title: archivedDeepLink.title,
                  fromDeepLink: true,
                });
              }}
            >
              Delete permanently
            </button>
            {onClearArchivedDeepLink && (
              <button
                type="button"
                className="studio-preview-outline"
                disabled={pending}
                onClick={onClearArchivedDeepLink}
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {showBrowser && (
        <div className="studio-saved-toolbar">
          <div
            className="studio-saved-scopes"
            role="group"
            aria-label="Saved game filter"
          >
            <button
              type="button"
              className="studio-preview-outline"
              aria-pressed={scope === "owned"}
              disabled={pending}
              onClick={() => {
                if (scope !== "owned") {
                  setScope("owned");
                  setNext(undefined);
                  setError("");
                  setStatus("");
                }
              }}
            >
              Active
              {counts !== null && (
                <span className="studio-saved-count">{counts.active}</span>
              )}
            </button>
            <button
              type="button"
              className="studio-preview-outline"
              aria-pressed={scope === "archived"}
              disabled={pending}
              onClick={() => {
                if (scope !== "archived") {
                  setScope("archived");
                  setNext(undefined);
                  setError("");
                  setStatus("");
                }
              }}
            >
              Archived
              {counts !== null && (
                <span className="studio-saved-count">{counts.archived}</span>
              )}
            </button>
          </div>
          <label className="studio-saved-search">
            <span className="studio-preview-sr-only">Search saved games</span>
            <input
              type="search"
              placeholder="Search saved games…"
              aria-label="Search saved games"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      )}

      <PersonalLibrary
        client={library}
        open={async (id) => open(await client.load(id))}
        {...(validGameId(sharedGame) &&
          validGameId(sharedRevision) &&
          sharedTitle && {
            shared: {
              gameId: sharedGame,
              revisionId: sharedRevision,
              title: sharedTitle,
            },
          })}
      />

      {showBrowser && (
        <div className="studio-saved-panel">
          {!scopeStale && games.length > 0 ? (
            <div className="studio-saved-list-scroll">
              <ul
                className="studio-saved-list"
                aria-label={
                  loadedScope === "owned"
                    ? "Active saved games"
                    : "Archived saved games"
                }
              >
                {games.map((game) => {
                  const ts = formatTimestamp(
                    loadedScope === "archived" ? game.archivedAt : game.savedAt,
                  );
                  return (
                    <li key={game.gameId} className="studio-saved-row">
                      <div className="studio-saved-row-meta">
                        <span className="studio-saved-row-title">
                          {game.title}
                        </span>
                        <div className="studio-saved-row-badges">
                          <span className="studio-saved-badge">
                            {game.hasStudioDraft ? "Lines" : "No Studio draft"}
                          </span>
                          {loadedScope === "archived" ? (
                            <span className="studio-saved-badge studio-saved-badge-archived">
                              Archived
                            </span>
                          ) : (
                            <span className="studio-saved-badge">
                              {game.visibility === "public"
                                ? "Public"
                                : "Private"}
                            </span>
                          )}
                          {ts && (
                            <span className="studio-saved-time">
                              {loadedScope === "archived"
                                ? "Archived"
                                : "Saved"}{" "}
                              <time dateTime={ts.iso}>{ts.label}</time>
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="studio-saved-row-actions">
                        {loadedScope === "owned" ? (
                          <>
                            {game.hasStudioDraft && (
                              <button
                                type="button"
                                className="studio-preview-soft"
                                aria-label={`Open ${game.title}`}
                                disabled={rowsBlocked}
                                onClick={() =>
                                  void action(() => openById(game.gameId))
                                }
                              >
                                Open
                              </button>
                            )}
                            <button
                              type="button"
                              className="studio-preview-outline"
                              aria-label={`Rename ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={() => {
                                setDialogError("");
                                setRenameTarget(game);
                              }}
                            >
                              Rename
                            </button>
                            <button
                              type="button"
                              className="studio-preview-outline"
                              aria-label={`Duplicate ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={() =>
                                void action(async () => {
                                  const sig = `duplicate:${game.gameId}`;
                                  const receipt = await client.duplicateGame(
                                    game.gameId,
                                    stableOpId(sig),
                                  );
                                  clearOpRetry(sig);
                                  setReloadToken((n) => n + 1);
                                  setStatus(`Duplicated “${receipt.title}”.`);
                                })
                              }
                            >
                              Duplicate
                            </button>
                            <button
                              type="button"
                              className="studio-preview-outline"
                              aria-label={`Archive ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={() => {
                                if (game.visibility === "public") {
                                  setDialogError("");
                                  setArchiveTarget(game);
                                } else {
                                  void runArchive(game);
                                }
                              }}
                            >
                              Archive
                            </button>
                            <button
                              type="button"
                              className="studio-preview-outline studio-saved-danger-btn"
                              aria-label={`Delete ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={() => {
                                setDialogError("");
                                setDeleteTarget({
                                  gameId: game.gameId,
                                  title: game.title,
                                });
                              }}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <>
                            {game.hasStudioDraft && (
                              <button
                                type="button"
                                className="studio-preview-soft"
                                aria-label={`Restore and open ${game.title}`}
                                disabled={rowsBlocked}
                                onClick={() =>
                                  void action(async () => {
                                    const sig = `restore-open:${game.gameId}`;
                                    await client.setArchived(
                                      game.gameId,
                                      false,
                                      stableOpId(sig),
                                    );
                                    clearOpRetry(sig);
                                    if (
                                      archivedDeepLink?.gameId === game.gameId
                                    ) {
                                      onClearArchivedDeepLink?.();
                                    }
                                    await openById(game.gameId);
                                  })
                                }
                              >
                                Restore &amp; Open
                              </button>
                            )}
                            <button
                              type="button"
                              className="studio-preview-outline"
                              aria-label={`Restore ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={() =>
                                void action(async () => {
                                  const sig = `restore:${game.gameId}`;
                                  await client.setArchived(
                                    game.gameId,
                                    false,
                                    stableOpId(sig),
                                  );
                                  clearOpRetry(sig);
                                  if (
                                    archivedDeepLink?.gameId === game.gameId
                                  ) {
                                    onClearArchivedDeepLink?.();
                                  }
                                  setGames((prev) =>
                                    prev.filter(
                                      (item) => item.gameId !== game.gameId,
                                    ),
                                  );
                                  setCounts((prev) =>
                                    prev
                                      ? {
                                          active: prev.active + 1,
                                          archived: Math.max(
                                            0,
                                            prev.archived - 1,
                                          ),
                                        }
                                      : prev,
                                  );
                                  setStatus(
                                    `Restored “${game.title}” to Active.`,
                                  );
                                })
                              }
                            >
                              Restore
                            </button>
                            {game.hasStudioDraft && (
                              <button
                                type="button"
                                className="studio-preview-outline"
                                aria-label={`Duplicate and open ${game.title}`}
                                disabled={rowsBlocked}
                                onClick={() =>
                                  void action(async () => {
                                    const sig = `duplicate-open:${game.gameId}`;
                                    const receipt = await client.duplicateGame(
                                      game.gameId,
                                      stableOpId(sig),
                                    );
                                    clearOpRetry(sig);
                                    await openById(receipt.gameId);
                                  })
                                }
                              >
                                Duplicate &amp; Open
                              </button>
                            )}
                            <button
                              type="button"
                              className="studio-preview-outline studio-saved-danger-btn"
                              aria-label={`Delete ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={() => {
                                setDialogError("");
                                setDeleteTarget({
                                  gameId: game.gameId,
                                  title: game.title,
                                });
                              }}
                            >
                              Delete permanently
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {next && (
                <div className="studio-saved-more">
                  <button
                    type="button"
                    className="studio-preview-outline"
                    disabled={rowsBlocked || loadingMore}
                    onClick={() => {
                      const requestSeq = querySeqRef.current;
                      const activeScope = scope;
                      const trimmed = search.trim();
                      const cursor = next;
                      moreAbortRef.current?.abort();
                      const abort = new AbortController();
                      moreAbortRef.current = abort;
                      setLoadingMore(true);
                      setError("");
                      void client
                        .listGames(
                          activeScope,
                          {
                            ...(trimmed ? { search: trimmed } : {}),
                            after: cursor,
                          },
                          abort.signal,
                        )
                        .then(
                          (page) => {
                            if (
                              abort.signal.aborted ||
                              requestSeq !== querySeqRef.current
                            )
                              return;
                            setGames((prev) =>
                              dedupeOwnedGames(prev, page.games),
                            );
                            setNext(page.next ?? undefined);
                            setCounts(page.counts);
                          },
                          (err: unknown) => {
                            if (
                              abort.signal.aborted ||
                              requestSeq !== querySeqRef.current
                            )
                              return;
                            setError(message(err));
                          },
                        )
                        .finally(() => {
                          if (moreAbortRef.current === abort) {
                            moreAbortRef.current = null;
                            setLoadingMore(false);
                          }
                        });
                    }}
                  >
                    More games
                  </button>
                </div>
              )}
            </div>
          ) : loading || scopeStale ? (
            <p className="studio-saved-empty">Loading saved games…</p>
          ) : (
            <p className="studio-saved-empty">
              {search.trim()
                ? "No matching saved games."
                : scope === "archived"
                  ? "No archived games."
                  : "No active saved games."}
            </p>
          )}
        </div>
      )}

      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}

      <RenameDialog
        open={renameTarget !== null}
        initialTitle={renameTarget?.title ?? ""}
        pending={pending}
        error={dialogError}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setRenameTarget(null);
            setDialogError("");
          }
        }}
        onConfirm={(nextTitle) => {
          if (renameTarget) void runRename(renameTarget, nextTitle);
        }}
      />

      <ArchiveConfirmDialog
        target={archiveTarget}
        dirty={false}
        isPublic={archiveTarget?.visibility === "public"}
        pending={pending}
        error={dialogError}
        onCancel={() => {
          setArchiveTarget(null);
          setDialogError("");
        }}
        onArchive={() => {
          if (archiveTarget) void runArchive(archiveTarget);
        }}
      />

      <DeleteConfirmDialog
        target={deleteTarget}
        pending={pending}
        error={dialogError}
        onCancel={() => {
          setDeleteTarget(null);
          setDialogError("");
        }}
        onConfirm={() => {
          if (deleteTarget) void runDelete(deleteTarget);
        }}
      />
    </section>
  );
}

const groups = [
  { label: "Symbol labels and icons", key: "presentation" },
  { label: "Paths", key: "lines" },
  { label: "Paytable and win rules", key: "payouts" },
  { label: "Free Spins", key: "features" },
  { label: "Target mix", key: "targets" },
] as const;
type Group = (typeof groups)[number]["key"];

function parts(draft: LinesDraft) {
  return {
    presentation: {
      symbols: draft.symbols.map(({ id, name, icon, color, artwork }) => ({
        id,
        name,
        icon,
        color,
        artwork,
      })),
      themeKit: draft.themeKit,
    },
    lines: draft.lines,
    payouts: {
      awards: draft.awards,
      paytable: draft.paytable,
      winRules: draft.winRules,
      autoFreeSpinsWinRules: draft.autoFreeSpinsWinRules,
      autoHoldSpinWinRules: draft.autoHoldSpinWinRules,
      autoGridEffectsWinRules: draft.autoGridEffectsWinRules,
    },
    features: {
      freeSpins: draft.freeSpins,
      holdSpin: draft.holdSpin,
      gridEffects: draft.gridEffects,
      modeOverrides: draft.modeOverrides,
      wagerModes: draft.wagerModes,
      activeWagerModeId: draft.activeWagerModeId,
    },
    targets: {
      targets: draft.targets,
      wagerTargets: draft.wagerTargets,
    },
  };
}

export function adoptRevisionParts(
  current: LinesDraft,
  source: LinesDraft,
  choices: readonly Group[],
) {
  return adopt(current, source, choices);
}

function adopt(
  current: LinesDraft,
  source: LinesDraft,
  choices: readonly Group[],
) {
  const adopted = parts(source);
  if (
    choices.includes("presentation") &&
    (current.symbols.length !== source.symbols.length ||
      current.symbols.some(
        (symbol) => !source.symbols.some(({ id }) => id === symbol.id),
      ))
  )
    throw new Error(
      "The symbol IDs differ. Fork the revision to keep its symbols.",
    );
  const adoptLines = choices.includes("lines");
  const adoptPayouts = choices.includes("payouts");
  const adoptFeatures = choices.includes("features");
  const currentDims = draftDimensions(current);
  const sourceDims = draftDimensions(source);
  if (
    (adoptLines || adoptPayouts || adoptFeatures) &&
    !sameDimensions(currentDims, sourceDims)
  )
    throw new Error(
      `This revision uses a ${sourceDims.reels}×${sourceDims.rows} grid, while the current draft is ${currentDims.reels}×${currentDims.rows}. Resize the current draft to ${sourceDims.reels}×${sourceDims.rows} first or fork the revision.`,
    );
  const effectiveLayout = adoptPayouts
    ? source.winRules?.layout
    : current.winRules?.layout;
  if (effectiveLayout && (adoptLines || adoptPayouts || adoptFeatures)) {
    const effectiveLines = adoptLines ? source.lines : current.lines;
    if (
      activeLines(effectiveLines).some(({ rows }) =>
        rows.some((row, reel) => !isActive(effectiveLayout, [reel, row])),
      )
    )
      throw new Error(
        "The selected revision parts conflict with this draft’s active-cell layout. Adjust the layout first or fork the revision.",
      );
    const effectiveActiveCells = activeCells(effectiveLayout).length;
    const effectiveFreeSpins = adoptFeatures
      ? source.freeSpins
      : current.freeSpins;
    const effectiveHoldSpin = adoptFeatures
      ? source.holdSpin
      : current.holdSpin;
    const effectiveWagerModes = adoptFeatures
      ? source.wagerModes
      : current.wagerModes;
    const anteOverrideTooHigh = (effectiveWagerModes ?? []).some(
      (mode) =>
        mode.kind === "ante-bet" &&
        Object.values(mode.triggerOverrides ?? {}).some(
          (threshold) => threshold > effectiveActiveCells,
        ),
    );
    if (
      (effectiveFreeSpins &&
        (effectiveFreeSpins.entryThreshold > effectiveActiveCells ||
          effectiveFreeSpins.retriggerThreshold > effectiveActiveCells)) ||
      (effectiveHoldSpin &&
        effectiveHoldSpin.entryThreshold > effectiveActiveCells) ||
      anteOverrideTooHigh
    )
      throw new Error(
        "The selected revision’s feature thresholds exceed the active-cell count of this layout. Adjust the layout first or fork the revision.",
      );
    const effectiveGridEffects = adoptFeatures
      ? source.gridEffects
      : current.gridEffects;
    if (
      effectiveGridEffects?.actions.some(
        (action) =>
          action.select.kind === "position" &&
          !isActive(effectiveLayout, [action.select.column, action.select.row]),
      )
    )
      throw new Error(
        "The selected revision’s Grid Effects target cells that are inactive in this layout. Adjust the layout first or fork the revision.",
      );
    if (
      current.reelWeights?.some(({ reel, rows }) =>
        rows.some(
          (row) =>
            row.maxVisible >
            (effectiveLayout.heights[reel] ?? currentDims.rows),
        ),
      )
    )
      throw new Error(
        "The selected revision’s layout conflicts with this draft’s per-reel arrangement limits. Adjust the layout first or fork the revision.",
      );
  }
  if (adoptPayouts && !adoptFeatures && current.freeSpins && !source.winRules)
    throw new Error(
      "This revision has no Win Rules. Also adopt Free Spins to remove the feature, or keep the current Paytable and win rules.",
    );
  if (adoptPayouts && !adoptFeatures && current.holdSpin && !source.winRules)
    throw new Error(
      "This revision has no Win Rules. Also adopt Features to remove Hold & Spin, or keep the current Paytable and win rules.",
    );
  if (adoptPayouts && !adoptFeatures && current.gridEffects && !source.winRules)
    throw new Error(
      "This revision has no Win Rules. Also adopt Grid Effects to remove the feature, or keep the current Paytable and win rules.",
    );
  if (
    adoptPayouts &&
    source.awards.some(
      (award) =>
        !current.symbols.some(
          (symbol) => symbol.enabled && symbol.id === award.symbolId,
        ),
    )
  )
    throw new Error(
      "Enable the symbols used by these awards before adopting the paytable.",
    );
  const freeSpinsBase =
    adoptFeatures && !source.freeSpins ? withoutFreeSpins(current) : current;
  const holdSpinBase =
    adoptFeatures && !source.holdSpin
      ? withoutHoldSpin(freeSpinsBase)
      : freeSpinsBase;
  const base =
    adoptFeatures && !source.gridEffects
      ? withoutGridEffects(holdSpinBase)
      : holdSpinBase;
  const candidate: Record<string, unknown> = {
    ...base,
    ...(adoptPayouts && {
      ...adopted.payouts,
      autoFreeSpinsWinRules: adoptFeatures
        ? source.autoFreeSpinsWinRules
        : undefined,
      autoHoldSpinWinRules: adoptFeatures
        ? source.autoHoldSpinWinRules
        : undefined,
      autoGridEffectsWinRules: adoptFeatures
        ? source.autoGridEffectsWinRules
        : undefined,
    }),
    ...(adoptFeatures && adopted.features),
    ...(choices.includes("presentation") && {
      symbols: current.symbols.map((symbol) => ({
        ...symbol,
        ...adopted.presentation.symbols.find(({ id }) => id === symbol.id),
      })),
      themeKit: adopted.presentation.themeKit,
    }),
    ...(choices.includes("lines") && { lines: adopted.lines }),
    ...(choices.includes("targets") && {
      targets: adopted.targets.targets,
      wagerTargets: adopted.targets.wagerTargets,
    }),
  };
  return decodeLinesDraft(
    cleanupOrphanedWagerModes(candidate as unknown as LinesDraft),
  );
}

function SavedHistory({
  owner,
  client,
  library,
  draft,
  saved,
  name,
  attach,
  open,
  close,
  RunHistoryView,
}: PreviewHistoryProps<LinesDraft> & {
  owner: string;
  client: Client;
  library: LibraryClient;
  RunHistoryView: ComponentType<RunHistoryProps>;
}) {
  const [title, setTitle] = useState(name);
  const [revisionName, setRevisionName] = useState("");
  const [forkTitle, setForkTitle] = useState("");
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [selected, setSelected] = useState(() =>
    saved ? remembered(revisionPreference(owner, saved.id)) : "",
  );
  const [comparison, setComparison] =
    useState<Awaited<ReturnType<Client["revision"]>>>();
  const [choices, setChoices] = useState<Group[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [conflict, setConflict] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<
    "archived" | "deleted" | null
  >(null);
  const [manual, setManual] = useState(false);
  const [show, setShow] = useState(false);
  const [publicVersion, setPublicVersion] = useState<number>();
  const [renameOpen, setRenameOpen] = useState(false);
  const [archivePrompt, setArchivePrompt] = useState<{
    readonly dirty: boolean;
    readonly isPublic: boolean;
  } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const dirty = useStudioValue(draft.dirty);
  const pending = useStudioValue(draft.pending);
  const history = useStudioValue(draft.history);
  const current = useStudioValue(draft.revision).value;
  const gameId = saved?.id;
  const active = revisions.find(({ id }) => id === selected);
  const saveRetry = useRef<{
    id: string;
    title: string;
    gameId: string | undefined;
    version: number;
    value: LinesDraft;
  } | null>(null);
  const saveAsNewRetry = useRef<{
    id: string;
    title: string;
    gameId: string | undefined;
    value: LinesDraft;
    artworkCopied: boolean;
    artworkRemoved: boolean;
  } | null>(null);
  const lifecycleRetry = useRef<{ signature: string; key: string } | null>(
    null,
  );
  const namedRetry = useRef<{ name: string; key: string } | null>(null);
  const forkRetry = useRef<{
    name: string;
    revision: string;
    key: string;
  } | null>(null);

  function stableLifecycleOpId(signature: string) {
    if (lifecycleRetry.current?.signature !== signature) {
      lifecycleRetry.current = { signature, key: operationId() };
    }
    return lifecycleRetry.current.key;
  }

  function clearLifecycleRetry(signature?: string) {
    if (!signature || lifecycleRetry.current?.signature === signature) {
      lifecycleRetry.current = null;
    }
  }

  function handleCrossTabLifecycleError(err: unknown): boolean {
    if (!gameId) return false;
    if (isGameArchivedError(err)) {
      saveRetry.current = null;
      setConflict(false);
      setRecoveryMode("archived");
      return true;
    }
    if (isGameNotFoundError(err)) {
      saveRetry.current = null;
      setConflict(false);
      setRecoveryMode("deleted");
      return true;
    }
    return false;
  }

  useEffect(() => {
    setTitle(saved?.title ?? name);
  }, [saved?.title, name]);

  useEffect(() => {
    if (!gameId || recoveryMode === "deleted") return;
    const abort = new AbortController();
    void client
      .list(gameId, abort.signal)
      .then(setRevisions, (err: unknown) => {
        if (abort.signal.aborted) return;
        if (isGameNotFoundError(err)) {
          saveRetry.current = null;
          setConflict(false);
          setRecoveryMode("deleted");
        }
        setError(message(err));
      });
    return () => abort.abort();
  }, [gameId, client, recoveryMode]);

  async function doWork(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      handleCrossTabLifecycleError(err);
      setError(message(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function save() {
    draft.finishEdit();
    const value = draft.revision.get().value;
    const previous = saveRetry.current;
    let attempt =
      previous && previous.value === value
        ? previous
        : {
            id: operationId(),
            title: saved?.title ?? title.trim(),
            gameId: previous?.gameId ?? gameId,
            version: saved?.version ?? 0,
            value,
          };
    saveRetry.current = attempt;
    try {
      const id =
        attempt.gameId ?? (await client.create(attempt.title, attempt.id));
      attempt = { ...attempt, gameId: id };
      saveRetry.current = attempt;
      const version = await client.save(
        id,
        attempt.version,
        attempt.value,
        attempt.id,
      );
      draft.markSaved(attempt.value);
      attach({ id, title: attempt.title, value: attempt.value, version });
      saveRetry.current = null;
      setRecoveryMode(null);
      setStatus("Draft saved");
      setManual(false);
    } catch (err) {
      if (handleCrossTabLifecycleError(err)) {
        throw err;
      }
      if (err instanceof GamesError && err.code === "game_revision_conflict") {
        saveRetry.current = null;
        setConflict(true);
      }
      throw err;
    }
  }

  async function saveEditsAsNewGame() {
    draft.finishEdit();
    const value = draft.revision.get().value;
    const baseTitle = (saved?.title ?? title).trim() || "Untitled";
    const copyTitle = baseTitle.endsWith(" (Copy)")
      ? baseTitle
      : `${baseTitle.slice(0, 73)} (Copy)`;
    let attempt = saveAsNewRetry.current ?? {
      id: operationId(),
      title: copyTitle,
      gameId: undefined,
      value,
      artworkCopied: false,
      artworkRemoved: false,
    };
    saveAsNewRetry.current = attempt;
    const newId =
      attempt.gameId ?? (await client.create(attempt.title, attempt.id));
    attempt = { ...attempt, gameId: newId };
    saveAsNewRetry.current = attempt;
    if (!attempt.artworkCopied) {
      const recovered = await copyReferencedAssetsOrStrip(
        saved?.id,
        newId,
        attempt.value,
      );
      const artworkRemoved = recovered !== attempt.value;
      let copied = recovered;
      if (artworkRemoved) {
        const kept = extractDraftAssetIds(recovered);
        const unchanged = draft.revision.get().value === attempt.value;
        draft.edit("Remove unavailable artwork", (value) =>
          stripMissingAssetRefs(value, kept),
        );
        if (unchanged) copied = draft.revision.get().value;
      }
      // The save below keeps one operation ID, so a retry must send this value.
      attempt = {
        ...attempt,
        value: copied,
        artworkCopied: true,
        artworkRemoved,
      };
      saveAsNewRetry.current = attempt;
    }
    const version = await client.save(newId, 0, attempt.value, attempt.id);
    draft.markSaved(attempt.value);
    attach({
      id: newId,
      title: attempt.title,
      value: attempt.value,
      version,
    });
    saveAsNewRetry.current = null;
    saveRetry.current = null;
    setRecoveryMode(null);
    setConflict(false);
    setRevisions([]);
    setSelected("");
    setComparison(undefined);
    setStatus(
      attempt.artworkRemoved
        ? "Saved as new game without artwork that could not be copied"
        : "Saved as new game",
    );
    setManual(false);
  }

  const autosave = useEffectEvent(() => {
    if (!busyRef.current) void doWork(save);
  });
  useEffect(() => {
    if (
      !gameId ||
      !dirty ||
      pending ||
      conflict ||
      recoveryMode !== null ||
      archivePrompt !== null ||
      deleteOpen ||
      manual ||
      saveRetry.current ||
      busy
    )
      return;
    const timer = window.setTimeout(autosave, 750);
    return () => window.clearTimeout(timer);
  }, [
    gameId,
    dirty,
    pending,
    conflict,
    recoveryMode,
    archivePrompt,
    deleteOpen,
    history,
    busy,
    manual,
  ]);

  function select(value: string) {
    setSelected(value);
    setComparison(undefined);
    setChoices([]);
    if (gameId) remember(revisionPreference(owner, gameId), value);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!conflict && recoveryMode === null && !pending) void doWork(save);
  }

  async function beginArchiveFlow() {
    if (!gameId || !saved || pending) return;
    draft.finishEdit();
    const isDirtyNow = draft.dirty.get();
    await doWork(async () => {
      let detail;
      try {
        detail = await client.game(gameId);
      } catch (err) {
        if (handleCrossTabLifecycleError(err)) throw err;
        throw new Error(
          "Could not verify this game’s sharing status before archiving. Try again.",
          { cause: err },
        );
      }
      const isPublic =
        detail.access === "owner" && detail.visibility === "public";
      if (isDirtyNow || isPublic) {
        setDialogError("");
        setArchivePrompt({ dirty: isDirtyNow, isPublic });
        return;
      }
      const sig = `archive:${gameId}`;
      await client.setArchived(gameId, true, stableLifecycleOpId(sig));
      clearLifecycleRetry(sig);
      close();
    });
  }

  async function confirmArchive(saveFirst: boolean) {
    if (!gameId || !saved) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDialogError("");
    setError("");
    try {
      if (saveFirst) {
        draft.finishEdit();
        if (
          saveRetry.current &&
          saveRetry.current.value !== draft.revision.get().value
        ) {
          saveRetry.current = null;
        }
        await save();
        if (draft.dirty.get() || draft.pending.get()) {
          setDialogError(
            "Edits changed while saving. Save your latest changes before archiving.",
          );
          return;
        }
      }
      const sig = `archive:${gameId}`;
      await client.setArchived(gameId, true, stableLifecycleOpId(sig));
      clearLifecycleRetry(sig);
      setArchivePrompt(null);
      close();
    } catch (err) {
      if (
        handleCrossTabLifecycleError(err) ||
        (err instanceof GamesError && err.code === "game_revision_conflict")
      ) {
        setArchivePrompt(null);
        setError(message(err));
      } else {
        setDialogError(message(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function confirmRename(nextTitle: string) {
    if (!gameId || !saved) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDialogError("");
    setError("");
    try {
      const sig = `rename:${gameId}:${nextTitle}`;
      const receipt = await client.renameGame(
        gameId,
        nextTitle,
        stableLifecycleOpId(sig),
      );
      clearLifecycleRetry(sig);
      attach({ ...saved, title: receipt.title });
      setTitle(receipt.title);
      setRenameOpen(false);
      setStatus("Game renamed");
    } catch (err) {
      if (handleCrossTabLifecycleError(err)) {
        setRenameOpen(false);
        setError(message(err));
      } else {
        setDialogError(message(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!gameId) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDialogError("");
    setError("");
    try {
      const sig = `delete:${gameId}`;
      await client.deleteGame(gameId, stableLifecycleOpId(sig));
      clearLifecycleRetry(sig);
      clearSavedDraftStorage(owner, gameId);
      setDeleteOpen(false);
      close();
    } catch (err) {
      if (isGameNotFoundError(err)) {
        clearSavedDraftStorage(owner, gameId);
        setDeleteOpen(false);
        close();
      } else {
        setDialogError(message(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  useReportDraftConflict(conflict || recoveryMode !== null, error);

  const currentParts = comparison ? parts(current) : null;
  const compared = comparison ? parts(comparison.value) : null;

  return (
    <section
      className="studio-saved-controls studio-draft-saved-section"
      aria-label="Saved draft and history"
    >
      <form className="studio-saved-form" onSubmit={submit}>
        {!saved && (
          <label>
            Draft name
            <input
              maxLength={80}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
        )}
        <button
          type="submit"
          className="studio-preview-primary studio-preview-full"
          disabled={
            busy ||
            pending ||
            conflict ||
            recoveryMode !== null ||
            (!saved && !title.trim())
          }
        >
          {saveRetry.current ? "Retry save" : "Save draft"}
        </button>
        {saved && (
          <span className="studio-saved-status" role="status">
            {recoveryMode === "archived"
              ? "Archived elsewhere"
              : recoveryMode === "deleted"
                ? "Deleted elsewhere"
                : dirty
                  ? "Unsaved edits"
                  : status || "Draft saved"}
          </span>
        )}
      </form>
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
            or discard them and return to Welcome.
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
            Discard and return to Welcome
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
      {error && <p role="alert">{error}</p>}
      <DraftHistorySlot />
      <div className="studio-preview-line studio-saved-secondary">
        {gameId && recoveryMode !== "deleted" && (
          <button
            type="button"
            className="studio-preview-outline"
            aria-expanded={show}
            onClick={() => setShow(!show)}
          >
            Saved history
          </button>
        )}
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
      </div>

      {gameId && saved && recoveryMode === null && (
        <div
          className="studio-saved-manage"
          role="group"
          aria-label="Manage saved game"
        >
          <span className="studio-saved-manage-heading">Manage game</span>
          <div className="studio-saved-manage-actions">
            <button
              type="button"
              className="studio-preview-outline"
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
              className="studio-preview-outline"
              disabled={busy || dirty || pending || conflict}
              onClick={() =>
                void doWork(async () => {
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
            <button
              type="button"
              className="studio-preview-outline"
              disabled={busy || pending}
              onClick={() => void beginArchiveFlow()}
            >
              Archive
            </button>
            <button
              type="button"
              className="studio-preview-outline studio-saved-danger-btn"
              disabled={busy}
              onClick={() => {
                setDialogError("");
                setDeleteOpen(true);
              }}
            >
              Delete permanently
            </button>
          </div>
          {(dirty || pending) && (
            <p className="studio-saved-hint">Save changes before duplicating</p>
          )}
        </div>
      )}

      {show && gameId && saved && recoveryMode !== "deleted" && (
        <div className="studio-saved-history">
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
              <button
                type="button"
                disabled={busy || recoveryMode !== null}
                onClick={() =>
                  void doWork(async () => {
                    const game = await client.game(gameId);
                    if (game.access !== "owner" || game.visibility !== "public")
                      throw new Error(
                        "Only a public game can share revisions, and Studio can't make a game public.",
                      );
                    setPublicVersion(game.visibilityRevision);
                    await client.share(gameId, active, game.visibilityRevision);
                    setRevisions(await client.list(gameId));
                  })
                }
              >
                {active.shared ? "Stop sharing revision" : "Share revision"}
              </button>
              {active.shared && (
                <a href={sharedLink(gameId, active.id)}>Shared revision link</a>
              )}
              {publicVersion !== undefined && active.shared && (
                <span role="status">Revision shared</span>
              )}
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
                  The adopted threshold uses this draft’s maximum return policy.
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
        </div>
      )}

      {saved && (
        <>
          <RenameDialog
            open={renameOpen}
            initialTitle={saved.title}
            pending={busy}
            error={dialogError}
            onOpenChange={(nextOpen) => {
              setRenameOpen(nextOpen);
              if (!nextOpen) setDialogError("");
            }}
            onConfirm={(nextTitle) => void confirmRename(nextTitle)}
          />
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

export function createPreviewPersistence(
  owner: string,
  RunHistoryView: ComponentType<RunHistoryProps> = RunHistory,
): PreviewPersistence<LinesDraft> {
  const client = createRevisionClient(owner);
  const library = createLibraryClient(owner);
  return {
    load: (id, signal) => client.load(id, signal),
    accessDenied: (error) =>
      isSessionFailure(error) ||
      (error instanceof GamesError && error.status === 404),
    archived: (error) => (error instanceof ArchivedGame ? error.game : null),
    noDraft: (error) => error instanceof LegacyGame,
    Chooser: ({ open, archivedDeepLink, onClearArchivedDeepLink }) => (
      <SavedChooser
        owner={owner}
        client={client}
        library={library}
        open={open}
        archivedDeepLink={archivedDeepLink ?? null}
        {...(onClearArchivedDeepLink ? { onClearArchivedDeepLink } : {})}
      />
    ),
    History: (props) => (
      <SavedHistory
        {...props}
        client={client}
        library={library}
        owner={owner}
        RunHistoryView={RunHistoryView}
      />
    ),
  };
}
