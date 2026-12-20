import { useEffect, useRef, useState } from "react";
import type { GameCounts, GameCursor, OwnedEntry } from "../../games/client";
import { validGameId } from "../../games/ids";
import { ArchivedGame, operationId } from "../../games/revision-client";
import type { LibraryClient } from "../../library/client";
import { PersonalLibrary } from "../../library/library";
import { EmptyState } from "../../stage-kit/empty-state";
import { ErrorState } from "../../stage-kit/error-state";
import { FieldError } from "../../stage-kit/field-error";
import { Skeleton } from "../../stage-kit/skeleton";
import type { ArchivedDraftInfo } from "../host";
import {
  ArchiveConfirmDialog,
  DeleteConfirmDialog,
  RenameDialog,
} from "./dialogs";
import {
  clearSavedDraftStorage,
  dedupeOwnedGames,
  formatTimestamp,
  message,
} from "./helpers";
import type { Client, PreviewOpen } from "./helpers";

export function SavedChooser({
  owner,
  client,
  library,
  onOpening,
  open,
  archivedDeepLink = null,
  onClearArchivedDeepLink,
}: {
  owner: string;
  client: Client;
  library: LibraryClient;
  onOpening: () => void;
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
  const [loadError, setLoadError] = useState("");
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
            setLoadError("");
            setError("");
            setLoading(false);
          },
          (err: unknown) => {
            if (abort.signal.aborted || seq !== querySeqRef.current) return;
            setLoadError(message(err));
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
  const showLoadedList = games.length > 0 && !scopeStale;
  const showLoadingSkeleton =
    !showLoadedList && (loading || (scopeStale && !loadError));
  const showEmptyState = !showLoadedList && !showLoadingSkeleton && !loadError;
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
                  onOpening();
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
                  if (hasStudioDraft) onOpening();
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
                  if (archivedDeepLink.hasStudioDraft) onOpening();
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
                  setLoadError("");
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
                  setLoadError("");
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
        onOpening={onOpening}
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

      {showBrowser &&
        (showLoadedList || showLoadingSkeleton || showEmptyState) && (
          <div className="studio-saved-panel">
            {showLoadedList ? (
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
                      loadedScope === "archived"
                        ? game.archivedAt
                        : game.savedAt,
                    );
                    return (
                      <li key={game.gameId} className="studio-saved-row">
                        <div className="studio-saved-row-meta">
                          <span className="studio-saved-row-title">
                            {game.title}
                          </span>
                          <div className="studio-saved-row-badges">
                            <span className="studio-saved-badge">
                              {game.hasStudioDraft
                                ? "Lines"
                                : "No Studio draft"}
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
                                    void action(() => {
                                      onOpening();
                                      return openById(game.gameId);
                                    })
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
                                      onOpening();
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
                                      onOpening();
                                      const sig = `duplicate-open:${game.gameId}`;
                                      const receipt =
                                        await client.duplicateGame(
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
            ) : showLoadingSkeleton ? (
              <Skeleton
                className="studio-saved-empty"
                label="Loading saved games…"
                rows={2}
              />
            ) : (
              <EmptyState
                align="start"
                className="studio-saved-empty"
                title={
                  search.trim()
                    ? "No matching saved games."
                    : scope === "archived"
                      ? "No archived games."
                      : "No active saved games."
                }
              />
            )}
          </div>
        )}

      {status && <p role="status">{status}</p>}
      {loadError && (
        <ErrorState
          title={loadError}
          onRetry={() => {
            setLoadError("");
            setReloadToken((n) => n + 1);
          }}
        />
      )}
      <FieldError>{error}</FieldError>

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
