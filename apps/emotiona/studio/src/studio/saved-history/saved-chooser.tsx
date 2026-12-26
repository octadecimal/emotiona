import {
  menuClassName,
  menuItemClassName,
  menuDividerClassName,
} from "@slotbench/ui/menu";
import { Button } from "@slotbench/ui/button";
import * as Popover from "@radix-ui/react-popover";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
  GameCounts,
  GameCursor,
  OwnedEntry,
  StudioGameSummary,
} from "../../games/client";
import { useStudioValue } from "../../model/draft";
import { SharedCard, useSharedRevision } from "./shared-card";
import type { OwnedGamePage } from "../../games/revision-client";
import { ArchivedGame, operationId } from "../../games/revision-client";
import type { LibraryClient } from "../../library/client";
import { PersonalLibrary } from "../../library/library";
import { EmptyState } from "@slotbench/ui/empty-state";
import { ErrorState } from "@slotbench/ui/error-state";
import { FieldError } from "@slotbench/ui/field-error";
import { StrokeIcon } from "../../stage-kit/icons";
import { isUnseen } from "../../stage-kit/dismissal";
import { showUnfinished } from "@slotbench/ui/toast";
import { symbolVectors } from "../../showcase/symbol-vectors";
import { Skeleton } from "@slotbench/ui/skeleton";
import type { ArchivedDraftInfo, BeginOpening } from "../host";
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
  renaming,
  trackRename,
} from "./helpers";
import type { Client, PreviewOpen } from "./helpers";
import { untilTurnEnds } from "../../model/opening-turn";

const modelNames = {
  lines: "Lines",
  ways: "Ways",
  clusters: "Clusters",
  patterns: "Patterns",
  counts: "Counts",
  mixed: "Mixed rules",
};

const featureNames = {
  "free-spins": "Free Spins",
  "hold-spin": "Hold & Spin",
  cascades: "Cascades",
  mixed: "Multiple features",
};

function gamePicture(model: keyof typeof modelNames | undefined) {
  switch (model) {
    case "ways":
      return "⭐";
    case "clusters":
    case "patterns":
      return "💎";
    default:
      return "🍒";
  }
}

type HomeGame = OwnedEntry & { readonly studioSummary?: StudioGameSummary };
type SummaryBatch = Pick<OwnedGamePage, "games" | "readSummaries">;

export function SavedChooser({
  owner,
  client,
  library,
  onOpening,
  returnToOpen,
  open,
  archivedDeepLink = null,
  onClearArchivedDeepLink,
  onCounts,
  startBlock,
}: {
  owner: string;
  client: Client;
  library: LibraryClient;
  onOpening: BeginOpening;
  returnToOpen?: (gameId: string, title: string, turn: AbortSignal) => boolean;
  open: PreviewOpen;
  archivedDeepLink?: ArchivedDraftInfo | null;
  onClearArchivedDeepLink?: () => void;
  onCounts?: (counts: GameCounts) => void;
  /** Templates and the tour. They lead Home while the library is empty. */
  startBlock?: ReactNode;
}) {
  const [scope, setScope] = useState<"owned" | "archived">("owned");
  const [loadedScope, setLoadedScope] = useState<"owned" | "archived">("owned");
  const [search, setSearch] = useState("");
  const [games, setGames] = useState<HomeGame[]>([]);
  const [counts, setCounts] = useState<GameCounts | null>(null);
  const [next, setNext] = useState<GameCursor>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const shared = useSharedRevision(client);
  const renames = useStudioValue(renaming);
  const home = useRef<HTMLDivElement>(null);
  const [renameTarget, setRenameTarget] = useState<OwnedEntry | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<OwnedEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    readonly gameId: string;
    readonly title: string;
    readonly fromDeepLink?: boolean;
  } | null>(null);
  const [dialogError, setDialogError] = useState("");
  const opRetry = useRef<{ signature: string; key: string } | null>(null);
  const querySeqRef = useRef(0);
  const summaryRequests = useRef(new Set<AbortController>());
  const moreAbortRef = useRef<AbortController | null>(null);

  function invalidatePageRequests() {
    querySeqRef.current += 1;
    for (const request of summaryRequests.current) request.abort();
    summaryRequests.current.clear();
  }

  function reloadGames() {
    invalidatePageRequests();
    setReloadToken((n) => n + 1);
  }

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

  const loadPageSummaries = useCallback((page: SummaryBatch, seq: number) => {
    if (!page.games.some((game) => game.hasStudioDraft)) return;
    const abort = new AbortController();
    const requests = summaryRequests.current;
    requests.add(abort);
    const rows = new Set(page.games);
    void page
      .readSummaries(abort.signal)
      .then(
        (summaries) => {
          if (
            abort.signal.aborted ||
            seq !== querySeqRef.current ||
            !summaries.size
          )
            return;
          // Page replacement and lifecycle changes use new row objects. Never
          // attach an earlier response to a renamed, restored, or reloaded row.
          setGames((current) =>
            current.map((row) => {
              const summary = summaries.get(row.gameId);
              return rows.has(row) && summary
                ? { ...row, studioSummary: summary }
                : row;
            }),
          );
        },
        () => {
          // Summary failures leave the list and its actions available.
        },
      )
      .finally(() => requests.delete(abort));
  }, []);

  useEffect(() => {
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    setLoadingMore(false);
    const seq = ++querySeqRef.current;
    const requests = summaryRequests.current;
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
            loadPageSummaries(page, seq);
          },
          (err: unknown) => {
            if (abort.signal.aborted || seq !== querySeqRef.current) return;
            setLoadError(message(err));
            setLoading(false);
          },
        );
    }, delay);
    return () => {
      querySeqRef.current += 1;
      window.clearTimeout(timer);
      abort.abort();
      for (const request of requests) request.abort();
      requests.clear();
    };
  }, [client, scope, search, reloadToken, loadPageSummaries]);

  useEffect(
    () => () => {
      moreAbortRef.current?.abort();
      moreAbortRef.current = null;
    },
    [],
  );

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

  /** An action that opens a game. Going elsewhere ends it. */
  const openingAction = (
    trigger: HTMLElement,
    work: (turn: AbortSignal) => Promise<void>,
  ) => action(() => untilTurnEnds(onOpening(trigger), work));

  async function restoreLinked(
    { gameId, title, hasStudioDraft }: ArchivedDraftInfo,
    turn?: AbortSignal,
  ) {
    const sig = `${hasStudioDraft ? "restore-open" : "restore"}:${gameId}`;
    await client.setArchived(gameId, false, stableOpId(sig));
    clearOpRetry(sig);
    onClearArchivedDeepLink?.();
    if (turn) return openById(gameId, title, turn);
    reloadGames();
    setStatus(`Restored “${title}” to Active.`);
  }

  async function duplicateLinked(
    { gameId }: ArchivedDraftInfo,
    turn?: AbortSignal,
  ) {
    const sig = `duplicate-open:${gameId}`;
    const receipt = await client.duplicateGame(gameId, stableOpId(sig));
    clearOpRetry(sig);
    onClearArchivedDeepLink?.();
    if (turn && receipt.hasStudioDraft)
      return openById(receipt.gameId, receipt.title, turn);
    reloadGames();
    setStatus(`Duplicated “${receipt.title}”.`);
  }

  /** Runs an action on the archived game a link names, which may not open. */
  function linkedAction(
    game: ArchivedDraftInfo,
    trigger: HTMLElement,
    work: (game: ArchivedDraftInfo, turn?: AbortSignal) => Promise<void>,
  ) {
    void (game.hasStudioDraft
      ? openingAction(trigger, (turn) => work(game, turn))
      : action(() => work(game)));
  }

  async function openById(
    gameId: string,
    title: string,
    turn: AbortSignal,
    changed = true,
  ) {
    if (returnToOpen?.(gameId, title, turn)) return;
    try {
      const saved = turn.aborted ? null : await client.load(gameId, turn);
      if (saved && !turn.aborted) open(saved, turn);
    } catch (err) {
      if (!turn.aborted) {
        if (err instanceof ArchivedGame) reloadGames();
        throw err;
      }
    }
    // Home stays while the host asks, so list the game the server changed.
    if (changed) reloadGames();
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
      if (isUnseen(home.current)) showUnfinished("Archiving", message(err));
      else if (archiveTarget) setDialogError(message(err));
      else setError(message(err));
    } finally {
      setPending(false);
    }
  }

  async function runRename(game: OwnedEntry, nextTitle: string) {
    if (renaming.get().has(game.gameId)) return;
    const sig = `rename:${game.gameId}:${nextTitle}`;
    const seq = querySeqRef.current;
    const row: HomeGame =
      games.find((item) => item.gameId === game.gameId) ?? game;
    setPending(true);
    setDialogError("");
    setError("");
    setStatus("");
    try {
      const receipt = await trackRename(game.gameId, () =>
        client.renameGame(game.gameId, nextTitle, stableOpId(sig)),
      );
      clearOpRetry(sig);
      setRenameTarget(null);
      if (seq !== querySeqRef.current) return;
      const { studioSummary, ...entry } = row;
      const renamed = {
        ...entry,
        title: receipt.title,
        savedAt: receipt.savedAt,
        contentRevision: receipt.contentRevision,
        visibility: receipt.visibility,
        visibilityRevision: receipt.visibilityRevision,
      };
      setGames((prev) =>
        prev.map((item) => {
          if (item.gameId !== game.gameId) return item;
          if (
            item.contentRevision === renamed.contentRevision &&
            item.studioSummary
          )
            return { ...renamed, studioSummary: item.studioSummary };
          return renamed;
        }),
      );
      if (
        renamed.hasStudioDraft &&
        (!studioSummary || row.contentRevision !== renamed.contentRevision)
      ) {
        loadPageSummaries(
          { games: [renamed], readSummaries: receipt.readSummaries },
          seq,
        );
      }
      setStatus(`Renamed to “${receipt.title}”.`);
    } catch (err) {
      if (isUnseen(home.current)) showUnfinished("Renaming", message(err));
      else setDialogError(message(err));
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
      reloadGames();
      setStatus(`Deleted “${target.title}”.`);
    } catch (err) {
      if (isUnseen(home.current)) showUnfinished("Deleting", message(err));
      else setDialogError(message(err));
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    if (counts) onCounts?.(counts);
  }, [counts, onCounts]);

  const totalGames = (counts?.active ?? 0) + (counts?.archived ?? 0);
  const scopeStale = loadedScope !== scope;
  const rowsBlocked = pending || loading || scopeStale;
  // Counts change only with a successful response or a change made here, so
  // an empty library stays empty while it refreshes or a refresh fails.
  const emptyLibrary = counts !== null && totalGames === 0;
  const showToolbar = counts !== null && !emptyLibrary;
  const showLoadedList = games.length > 0 && !scopeStale;
  // A failed load stands in the list's place, never beside an empty message.
  const showPanel = showLoadedList || (!loadError && !emptyLibrary);
  const showLoadingSkeleton = !showLoadedList && (loading || scopeStale);
  const deepLinkTimestamp = archivedDeepLink
    ? formatTimestamp(archivedDeepLink.archivedAt)
    : null;

  const showSection =
    showToolbar || showPanel || Boolean(loadError || status || error);
  const saved = showSection && (
    <section
      key="saved"
      className="studio-saved-section studio-welcome-saved"
      aria-label="Saved games"
    >
      {showToolbar && (
        <div className="studio-saved-toolbar">
          <div
            className="studio-saved-scopes"
            role="group"
            aria-label="Saved game filter"
          >
            <Button
              type="button"
              variant="secondary"
              wrap
              aria-pressed={scope === "owned"}
              disabled={pending}
              onClick={() => {
                if (scope !== "owned") {
                  invalidatePageRequests();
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
            </Button>
            <Button
              type="button"
              variant="secondary"
              wrap
              aria-pressed={scope === "archived"}
              disabled={pending}
              onClick={() => {
                if (scope !== "archived") {
                  invalidatePageRequests();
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
            </Button>
          </div>
          <label className="studio-saved-search">
            <span className="studio-preview-sr-only">Search saved games</span>
            <input
              type="search"
              placeholder="Search saved games…"
              aria-label="Search saved games"
              value={search}
              onChange={(event) => {
                invalidatePageRequests();
                setSearch(event.target.value);
              }}
            />
          </label>
        </div>
      )}

      {loadError && (
        <ErrorState
          title="Your saved games didn’t load"
          description="Nothing was changed. Check your connection and try again."
          details={loadError}
          onRetry={() => {
            setLoadError("");
            reloadGames();
          }}
        />
      )}
      {showPanel && (
        <div className="studio-saved-panel">
          {showLoadedList ? (
            <div className="studio-saved-list-scroll">
              <table
                className="studio-home-games"
                role="table"
                aria-label={
                  loadedScope === "owned"
                    ? "Active saved games"
                    : "Archived saved games"
                }
              >
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col">Game</th>
                    <th scope="col">Progress</th>
                    <th scope="col" className="studio-home-game-rtp">
                      Target RTP
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Edited</th>
                    <th scope="col">
                      <span className="studio-preview-sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {games.map((game) => {
                    const edited = formatTimestamp(game.savedAt, true);
                    const summary = game.studioSummary;
                    const stage = summary?.generated
                      ? "Generate"
                      : summary?.targetRtp != null
                        ? "Targets"
                        : summary
                          ? "Game"
                          : undefined;
                    const status =
                      loadedScope === "archived"
                        ? "Archived"
                        : summary?.generated
                          ? "Generated"
                          : summary
                            ? "Draft"
                            : "—";
                    const rtp =
                      summary?.targetRtp == null
                        ? "—"
                        : `${(summary.targetRtp * 100).toFixed(2)}%`;
                    const kind = summary
                      ? `${summary.reels}×${summary.rows} ${modelNames[summary.winModel]}${summary.feature ? ` · ${featureNames[summary.feature]}` : ""}`
                      : game.hasStudioDraft
                        ? "Studio draft"
                        : "No Studio draft";
                    const name = (
                      <>
                        <span
                          className="studio-home-game-tile"
                          aria-hidden="true"
                        >
                          <svg viewBox="0 0 48 48">
                            {symbolVectors[gamePicture(summary?.winModel)]}
                          </svg>
                        </span>
                        <span className="studio-home-game-title">
                          <span
                            className="studio-saved-row-title"
                            title={game.title}
                          >
                            {game.title}
                          </span>
                          <span className="studio-home-game-kind">
                            {kind}
                            {!game.hasStudioDraft && edited && (
                              <time
                                className="studio-home-phone-edited"
                                dateTime={edited.iso}
                              >
                                {" "}
                                · {edited.label}
                              </time>
                            )}
                          </span>
                        </span>
                      </>
                    );
                    return (
                      <tr
                        key={game.gameId}
                        className="studio-home-game-row"
                        role="row"
                        data-has-draft={game.hasStudioDraft}
                      >
                        <td className="studio-home-game-name" role="cell">
                          {game.hasStudioDraft && loadedScope === "owned" ? (
                            <button
                              type="button"
                              aria-label={`Open ${game.title}`}
                              disabled={rowsBlocked}
                              onClick={({ currentTarget }) =>
                                void openingAction(currentTarget, (turn) =>
                                  openById(
                                    game.gameId,
                                    game.title,
                                    turn,
                                    false,
                                  ),
                                )
                              }
                            >
                              {name}
                            </button>
                          ) : (
                            <div>{name}</div>
                          )}
                        </td>
                        <td className="studio-home-game-progress" role="cell">
                          {stage ? (
                            <>
                              <span
                                className="studio-home-progress-bars"
                                aria-hidden="true"
                              >
                                {[
                                  "Game",
                                  "Targets",
                                  "Optimize",
                                  "Generate",
                                  "Analyze",
                                  "Export",
                                ].map((step) => (
                                  <span
                                    key={step}
                                    data-reached={
                                      step === "Game" ||
                                      (step === "Targets" &&
                                        summary?.targetRtp != null) ||
                                      (step === "Generate" &&
                                        summary?.generated === true)
                                    }
                                  />
                                ))}
                              </span>
                              <span>{stage}</span>
                            </>
                          ) : (
                            <span className="studio-home-no-progress">—</span>
                          )}
                          {edited && (
                            <time
                              className="studio-home-phone-edited"
                              dateTime={edited.iso}
                            >
                              {stage ? " · " : ""}
                              {edited.label}
                            </time>
                          )}
                        </td>
                        <td className="studio-home-game-rtp" role="cell">
                          {rtp}
                        </td>
                        <td className="studio-home-game-status" role="cell">
                          {status === "—" ? (
                            status
                          ) : (
                            <span
                              className="studio-home-chip"
                              data-status={status}
                            >
                              {status}
                            </span>
                          )}
                        </td>
                        <td className="studio-home-game-edited" role="cell">
                          {edited ? (
                            <time dateTime={edited.iso}>{edited.label}</time>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="studio-home-game-actions" role="cell">
                          <Popover.Root>
                            <Popover.Trigger asChild>
                              <button
                                type="button"
                                aria-label={`Actions for ${game.title}`}
                                disabled={rowsBlocked}
                                className="studio-home-game-menu"
                              >
                                <StrokeIcon size={16}>
                                  <path
                                    d="M5 12h.01M12 12h.01M19 12h.01"
                                    strokeWidth="3"
                                  />
                                </StrokeIcon>
                              </button>
                            </Popover.Trigger>
                            <Popover.Portal>
                              <Popover.Content
                                sideOffset={4}
                                align="end"
                                className={menuClassName(
                                  "studio-home-game-popover",
                                )}
                                aria-label={`Actions for ${game.title}`}
                              >
                                <p className="studio-home-menu-note">
                                  {summary && (
                                    <span className="studio-home-phone-details">
                                      {kind} ·{" "}
                                      {rtp === "—"
                                        ? "No target RTP"
                                        : `${rtp} target RTP`}
                                    </span>
                                  )}
                                  {game.visibility === "public"
                                    ? "Public"
                                    : "Private"}
                                </p>
                                {loadedScope === "owned" ? (
                                  <>
                                    <Popover.Close asChild>
                                      <button
                                        type="button"
                                        className={menuItemClassName()}
                                        aria-label={`Rename ${game.title}`}
                                        disabled={
                                          rowsBlocked ||
                                          renames.has(game.gameId)
                                        }
                                        onClick={() => {
                                          setDialogError("");
                                          setRenameTarget(game);
                                        }}
                                      >
                                        Rename
                                      </button>
                                    </Popover.Close>
                                    <Popover.Close asChild>
                                      <button
                                        type="button"
                                        className={menuItemClassName()}
                                        aria-label={`Duplicate ${game.title}`}
                                        disabled={rowsBlocked}
                                        onClick={() =>
                                          void action(async () => {
                                            const sig = `duplicate:${game.gameId}`;
                                            const receipt =
                                              await client.duplicateGame(
                                                game.gameId,
                                                stableOpId(sig),
                                              );
                                            clearOpRetry(sig);
                                            reloadGames();
                                            setStatus(
                                              `Duplicated “${receipt.title}”.`,
                                            );
                                          })
                                        }
                                      >
                                        Duplicate
                                      </button>
                                    </Popover.Close>
                                    <Popover.Close asChild>
                                      <button
                                        type="button"
                                        className={menuItemClassName()}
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
                                    </Popover.Close>
                                    <div className={menuDividerClassName()} />
                                    <Popover.Close asChild>
                                      <button
                                        type="button"
                                        className={menuItemClassName()}
                                        data-tone="danger"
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
                                    </Popover.Close>
                                  </>
                                ) : (
                                  <>
                                    {game.hasStudioDraft && (
                                      <Popover.Close asChild>
                                        <button
                                          type="button"
                                          className={menuItemClassName()}
                                          aria-label={`Restore and open ${game.title}`}
                                          disabled={rowsBlocked}
                                          onClick={({ currentTarget }) =>
                                            void openingAction(
                                              currentTarget,
                                              async (turn) => {
                                                const sig = `restore-open:${game.gameId}`;
                                                await client.setArchived(
                                                  game.gameId,
                                                  false,
                                                  stableOpId(sig),
                                                );
                                                clearOpRetry(sig);
                                                if (
                                                  archivedDeepLink?.gameId ===
                                                  game.gameId
                                                ) {
                                                  onClearArchivedDeepLink?.();
                                                }
                                                await openById(
                                                  game.gameId,
                                                  game.title,
                                                  turn,
                                                );
                                              },
                                            )
                                          }
                                        >
                                          Restore &amp; Open
                                        </button>
                                      </Popover.Close>
                                    )}
                                    <Popover.Close asChild>
                                      <button
                                        type="button"
                                        className={menuItemClassName()}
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
                                              archivedDeepLink?.gameId ===
                                              game.gameId
                                            ) {
                                              onClearArchivedDeepLink?.();
                                            }
                                            setGames((prev) =>
                                              prev.filter(
                                                (item) =>
                                                  item.gameId !== game.gameId,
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
                                    </Popover.Close>
                                    {game.hasStudioDraft && (
                                      <Popover.Close asChild>
                                        <button
                                          type="button"
                                          className={menuItemClassName()}
                                          aria-label={`Duplicate and open ${game.title}`}
                                          disabled={rowsBlocked}
                                          onClick={({ currentTarget }) =>
                                            void openingAction(
                                              currentTarget,
                                              async (turn) => {
                                                const sig = `duplicate-open:${game.gameId}`;
                                                const receipt =
                                                  await client.duplicateGame(
                                                    game.gameId,
                                                    stableOpId(sig),
                                                  );
                                                clearOpRetry(sig);
                                                await openById(
                                                  receipt.gameId,
                                                  receipt.title,
                                                  turn,
                                                );
                                              },
                                            )
                                          }
                                        >
                                          Duplicate &amp; Open
                                        </button>
                                      </Popover.Close>
                                    )}
                                    <div className={menuDividerClassName()} />
                                    <Popover.Close asChild>
                                      <button
                                        type="button"
                                        className={menuItemClassName()}
                                        data-tone="danger"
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
                                    </Popover.Close>
                                  </>
                                )}
                              </Popover.Content>
                            </Popover.Portal>
                          </Popover.Root>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {next && (
                <div className="studio-saved-more">
                  <Button
                    type="button"
                    variant="secondary"
                    wrap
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
                            loadPageSummaries(page, requestSeq);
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
                  </Button>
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
      <FieldError>{error}</FieldError>
    </section>
  );
  const personalLibrary = (
    <div key="library" className="studio-home-library">
      <PersonalLibrary
        client={library}
        hint="Your own templates and imports"
        onOpening={onOpening}
        open={(id, turn) => openById(id, "", turn)}
        {...(shared.state.kind === "ready" && {
          shared: {
            gameId: shared.gameId,
            revisionId: shared.state.revision.id,
            title: shared.state.revision.name,
          },
        })}
      />
    </div>
  );
  const start = <Fragment key="start">{startBlock}</Fragment>;

  return (
    <div ref={home} className="studio-saved-controls studio-saved-browser">
      <SharedCard
        key="shared"
        client={client}
        shared={shared}
        disabled={pending}
        onOpening={onOpening}
        open={open}
        onCopied={reloadGames}
      />

      {archivedDeepLink && (
        <div
          key="archived"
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
            <Button
              type="button"
              variant="primary"
              wrap
              disabled={pending}
              onClick={({ currentTarget }) =>
                linkedAction(archivedDeepLink, currentTarget, restoreLinked)
              }
            >
              {archivedDeepLink.hasStudioDraft ? "Restore & Open" : "Restore"}
            </Button>
            <Button
              type="button"
              wrap
              disabled={pending}
              onClick={({ currentTarget }) =>
                linkedAction(archivedDeepLink, currentTarget, duplicateLinked)
              }
            >
              Duplicate
            </Button>
            <Button
              type="button"
              variant="secondary"
              wrap
              className="studio-saved-danger-btn"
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
            </Button>
            {onClearArchivedDeepLink && (
              <Button
                type="button"
                variant="secondary"
                wrap
                disabled={pending}
                onClick={onClearArchivedDeepLink}
              >
                Dismiss
              </Button>
            )}
          </div>
        </div>
      )}

      {emptyLibrary
        ? [saved, start, personalLibrary]
        : [saved, personalLibrary, start]}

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
    </div>
  );
}
