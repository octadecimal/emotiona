import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import type { FormEvent } from "react";
import { reportUnauthenticated } from "../auth/client";
import { MAX_GAME_TITLE_UNITS, validGameTitle } from "../targets/service";
import { isGameNotFoundError, isSessionFailure } from "./client";
import type {
  GameCounts,
  GameCursor,
  GameEntry,
  GamesClient,
  GameScope,
  OwnedEntry,
  PreparedMutation,
  PublicEntry,
  Visibility,
} from "./client";
import { clearSavedGameStorage } from "./use-saved-games";

const dates = new Intl.DateTimeFormat(undefined, {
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
    label: dates.format(date),
  };
}

export function dedupeGames(
  existing: readonly GameEntry[],
  incoming: readonly GameEntry[],
): GameEntry[] {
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

export function RenameGameDialog({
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
  const inputId = useId();
  const errorId = useId();
  const [value, setValue] = useState(initialTitle);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (open) {
      setValue(initialTitle);
      setInvalid(false);
    }
  }, [open, initialTitle]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const trimmed = value.trim();
    if (!validGameTitle(trimmed)) {
      setInvalid(true);
      event.currentTarget.querySelector("input")?.focus();
      return;
    }
    onConfirm(trimmed);
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay saved-lifecycle-overlay" />
        <Dialog.Content className="dialog-card saved-lifecycle-dialog">
          <Dialog.Title className="dialog-title">Rename game</Dialog.Title>
          <Dialog.Description className="dialog-description">
            Choose a new title for this saved game.
          </Dialog.Description>
          <form className="game-form" onSubmit={submit} noValidate>
            <div className="name-field">
              <label htmlFor={inputId}>Game name</label>
              <input
                id={inputId}
                autoComplete="off"
                maxLength={MAX_GAME_TITLE_UNITS}
                required
                disabled={pending}
                value={value}
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(event) => {
                  setValue(event.currentTarget.value);
                  setInvalid(false);
                }}
              />
              {invalid && (
                <p id={errorId} role="alert">
                  Enter a game name.
                </p>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <div className="dialog-actions">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={pending}
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="submit"
                className="button button-primary"
                disabled={pending}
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

export function ArchiveGameDialog({
  target,
  dirty,
  sessionOnly = false,
  isPublic,
  pending,
  error,
  onCancel,
  onArchive,
  onSaveAndArchive,
}: {
  target: { readonly gameId: string; readonly title: string } | null;
  dirty: boolean;
  sessionOnly?: boolean;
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
        <AlertDialog.Overlay className="dialog-overlay saved-lifecycle-overlay" />
        <AlertDialog.Content className="dialog-card saved-lifecycle-dialog">
          <AlertDialog.Title className="dialog-title">
            {target ? `Archive “${target.title}”?` : "Archive game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            {dirty
              ? "You have unsaved edits in this tab. Save them before archiving, or discard them and archive the last saved version."
              : isPublic
                ? "Archiving hides this game from your active list, switches its visibility to private, and revokes access to public and shared revision links. Restoring later keeps it private until you publish again."
                : "Archiving hides this game from your active list. You can restore or duplicate it later from Archived."}
            {dirty && isPublic
              ? " Archiving also switches visibility to private and revokes public and shared revision links."
              : ""}
            {sessionOnly
              ? " Session-only symbol changes stay only in this tab until cleared."
              : ""}
          </AlertDialog.Description>
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <AlertDialog.Cancel asChild>
              <button
                type="button"
                className="button button-secondary"
                disabled={pending}
              >
                Cancel
              </button>
            </AlertDialog.Cancel>
            {dirty && onSaveAndArchive && (
              <button
                type="button"
                className="button button-primary"
                disabled={pending}
                onClick={onSaveAndArchive}
              >
                {pending ? "Archiving…" : "Save & archive"}
              </button>
            )}
            <button
              type="button"
              className={
                dirty ? "button button-danger" : "button button-primary"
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

export function DeleteGameDialog({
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
        <AlertDialog.Overlay className="dialog-overlay saved-lifecycle-overlay" />
        <AlertDialog.Content className="dialog-card saved-lifecycle-dialog">
          <AlertDialog.Title className="dialog-title">
            {target ? `Delete “${target.title}” permanently?` : "Delete game?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="dialog-description">
            This permanently removes the saved draft, its named revisions, and
            generation runs or exports linked to this saved game (active
            downloads finish first). Pre-save runs, independent copies, and
            personal templates stay intact. This cannot be undone.
          </AlertDialog.Description>
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <AlertDialog.Cancel asChild>
              <button
                type="button"
                className="button button-secondary"
                disabled={pending}
              >
                Cancel
              </button>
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

export function AudienceFields({
  visibility,
  onChange,
  disabled = false,
}: {
  visibility: Visibility;
  onChange: (value: Visibility) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="saved-audience" disabled={disabled}>
      <legend>Who can open this game?</legend>
      <label>
        <input
          type="radio"
          name="audience"
          aria-label="Public"
          aria-describedby={`${id}-public`}
          checked={visibility === "public"}
          onChange={() => onChange("public")}
        />
        <span>
          <strong>Public</strong>
          <small id={`${id}-public`}>
            Signed-in members can view and copy completed runs in the saved
            history. Your drafts stay private.
          </small>
        </span>
      </label>
      <label>
        <input
          type="radio"
          name="audience"
          aria-label="Private"
          aria-describedby={`${id}-private`}
          checked={visibility === "private"}
          onChange={() => onChange("private")}
        />
        <span>
          <strong>Private</strong>
          <small id={`${id}-private`}>
            Only you can find and open this game.
          </small>
        </span>
      </label>
    </fieldset>
  );
}

function PublicGameRow({
  game,
  onOpen,
  disabled,
}: {
  game: PublicEntry;
  onOpen: (id: string) => void;
  disabled: boolean;
}) {
  const ts = formatTimestamp(game.publicChangedAt);
  return (
    <li className="saved-game-list-item">
      <button
        type="button"
        className="saved-game-row"
        onClick={() => onOpen(game.gameId)}
        disabled={disabled}
      >
        <span className="saved-game-info">
          <span className="saved-game-identity">
            <strong>{game.title}</strong>
            <span className="saved-visibility">Public</span>
          </span>
          <small>
            {game.owner} · {game.gameId.slice(0, 8)}
          </small>
          <small>View only</small>
        </span>
        <span className="saved-game-date">
          {ts && <time dateTime={ts.iso}>{ts.label}</time>}
          <span>Open →</span>
        </span>
      </button>
    </li>
  );
}

function OwnedGameRow({
  game,
  archived,
  disabled,
  onOpen,
  onRename,
  onDuplicate,
  onArchive,
  onRestore,
  onDelete,
}: {
  game: OwnedEntry;
  archived: boolean;
  disabled: boolean;
  onOpen: (id: string) => void;
  onRename: (game: OwnedEntry) => void;
  onDuplicate: (game: OwnedEntry) => void;
  onArchive: (game: OwnedEntry) => void;
  onRestore: (game: OwnedEntry) => void;
  onDelete: (game: OwnedEntry) => void;
}) {
  const ts = formatTimestamp(archived ? game.archivedAt : game.savedAt);
  return (
    <li className="saved-game-list-item saved-game-owned-row">
      <div className="saved-game-owned-head">
        <div className="saved-game-info">
          <span className="saved-game-identity">
            <strong>{game.title}</strong>
            {archived ? (
              <span className="saved-visibility saved-visibility-archived">
                Archived
              </span>
            ) : (
              <span className="saved-visibility">
                {game.visibility === "public" ? "Public" : "Private"}
              </span>
            )}
            {game.hasStudioDraft && (
              <span className="saved-visibility">Lines</span>
            )}
          </span>
          <small>
            {game.owner} · {game.gameId.slice(0, 8)}
          </small>
        </div>
        {ts && (
          <span className="saved-game-date">
            <time dateTime={ts.iso}>
              {archived ? "Archived" : "Saved"} {ts.label}
            </time>
          </span>
        )}
      </div>
      <div className="saved-game-actions">
        {archived ? (
          <>
            <button
              type="button"
              className="button button-primary"
              aria-label={`Restore ${game.title}`}
              disabled={disabled}
              onClick={() => onRestore(game)}
            >
              Restore
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Open ${game.title}`}
              disabled={disabled}
              onClick={() => onOpen(game.gameId)}
            >
              Open
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Duplicate ${game.title}`}
              disabled={disabled}
              onClick={() => onDuplicate(game)}
            >
              Duplicate
            </button>
            <button
              type="button"
              className="button button-danger"
              aria-label={`Delete ${game.title}`}
              disabled={disabled}
              onClick={() => onDelete(game)}
            >
              Delete permanently
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="button button-primary"
              aria-label={`Open ${game.title}`}
              disabled={disabled}
              onClick={() => onOpen(game.gameId)}
            >
              Open
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Rename ${game.title}`}
              disabled={disabled}
              onClick={() => onRename(game)}
            >
              Rename
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Duplicate ${game.title}`}
              disabled={disabled}
              onClick={() => onDuplicate(game)}
            >
              Duplicate
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Archive ${game.title}`}
              disabled={disabled}
              onClick={() => onArchive(game)}
            >
              Archive
            </button>
            <button
              type="button"
              className="button button-danger"
              aria-label={`Delete ${game.title}`}
              disabled={disabled}
              onClick={() => onDelete(game)}
            >
              Delete permanently
            </button>
          </>
        )}
      </div>
    </li>
  );
}

export function GameBrowser({
  client,
  connect,
  onOpen,
  onClose,
  onCloseAutoFocus,
  busy,
  failure,
  accountUsername,
}: {
  client: GamesClient;
  connect: (signal: AbortSignal) => Promise<string>;
  onOpen: (id: string) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
  busy: boolean;
  failure: string | null;
  accountUsername?: string | undefined;
}) {
  const [scope, setScope] = useState<GameScope>("owned");
  const [loadedScope, setLoadedScope] = useState<GameScope>("owned");
  const [search, setSearch] = useState("");
  const [games, setGames] = useState<GameEntry[]>([]);
  const [next, setNext] = useState<GameCursor | null>(null);
  const [counts, setCounts] = useState<GameCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [actionPending, setActionPending] = useState(false);
  const [renameTarget, setRenameTarget] = useState<OwnedEntry | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<OwnedEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OwnedEntry | null>(null);
  const [dialogError, setDialogError] = useState("");

  const querySeqRef = useRef(0);
  const moreAbortRef = useRef<AbortController | null>(null);
  const actionAbortRef = useRef<AbortController | null>(null);
  const opRetryRef = useRef<{ signature: string; key: string } | null>(null);
  const getContext = useEffectEvent(connect);

  function stableOpId(signature: string) {
    if (opRetryRef.current?.signature !== signature) {
      opRetryRef.current = { signature, key: crypto.randomUUID() };
    }
    return opRetryRef.current.key;
  }

  function clearOpRetry(signature?: string) {
    if (!signature || opRetryRef.current?.signature === signature) {
      opRetryRef.current = null;
    }
  }

  useEffect(() => {
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    setLoadingMore(false);
    const seq = ++querySeqRef.current;
    const abort = new AbortController();
    const trimmed = search.trim();
    setLoading(true);
    setError("");
    async function load() {
      try {
        const context = await getContext(abort.signal);
        const result = await client.list(
          context,
          scope,
          trimmed ? { search: trimmed } : {},
          abort.signal,
        );
        if (abort.signal.aborted || seq !== querySeqRef.current) return;
        setLoadedScope(scope);
        setGames(result.games);
        setNext(result.next);
        if (result.counts) setCounts(result.counts);
        setError("");
        setLoading(false);
      } catch (err) {
        if (abort.signal.aborted || seq !== querySeqRef.current) return;
        if (isSessionFailure(err)) reportUnauthenticated();
        setError(errorText(err));
        setLoading(false);
      }
    }
    const timer = window.setTimeout(() => void load(), trimmed ? 150 : 0);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [client, scope, search, attempt]);

  useEffect(
    () => () => {
      moreAbortRef.current?.abort();
      moreAbortRef.current = null;
      actionAbortRef.current?.abort();
      actionAbortRef.current = null;
    },
    [],
  );

  function switchScope(nextScope: GameScope) {
    if (scope === nextScope) return;
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    setLoadingMore(false);
    setScope(nextScope);
    setNext(null);
    setError("");
    setStatus("");
  }

  function loadMore() {
    if (!next || loadingMore || loading || loadedScope !== scope) return;
    const requestSeq = querySeqRef.current;
    const activeScope = scope;
    const trimmed = search.trim();
    const cursor = next;
    moreAbortRef.current?.abort();
    const abort = new AbortController();
    moreAbortRef.current = abort;
    setLoadingMore(true);
    setError("");
    void (async () => {
      try {
        const context = await getContext(abort.signal);
        const result = await client.list(
          context,
          activeScope,
          {
            ...(trimmed ? { search: trimmed } : {}),
            after: cursor,
          },
          abort.signal,
        );
        if (abort.signal.aborted || requestSeq !== querySeqRef.current) return;
        setGames((prev) => dedupeGames(prev, result.games));
        setNext(result.next);
        if (result.counts) setCounts(result.counts);
      } catch (err) {
        if (abort.signal.aborted || requestSeq !== querySeqRef.current) return;
        if (isSessionFailure(err)) reportUnauthenticated();
        setError(errorText(err));
      } finally {
        if (moreAbortRef.current === abort) {
          moreAbortRef.current = null;
          setLoadingMore(false);
        }
      }
    })();
  }

  async function runRowAction(
    work: (context: string, signal: AbortSignal) => Promise<void>,
    targetDialog = false,
  ) {
    actionAbortRef.current?.abort();
    const abort = new AbortController();
    actionAbortRef.current = abort;
    setActionPending(true);
    setDialogError("");
    setError("");
    setStatus("");
    try {
      const context = await getContext(abort.signal);
      if (abort.signal.aborted) return;
      await work(context, abort.signal);
    } catch (err) {
      if (abort.signal.aborted) return;
      if (isSessionFailure(err)) reportUnauthenticated();
      const msg = errorText(err);
      if (targetDialog) setDialogError(msg);
      else setError(msg);
    } finally {
      if (actionAbortRef.current === abort) {
        actionAbortRef.current = null;
        setActionPending(false);
      }
    }
  }

  async function runRename(game: OwnedEntry, nextTitle: string) {
    const sig = `rename:${game.gameId}:${nextTitle}`;
    await runRowAction(async (context, signal) => {
      const receipt = await client.renameGame(
        context,
        { gameId: game.gameId, title: nextTitle, operationId: stableOpId(sig) },
        signal,
      );
      clearOpRetry(sig);
      setRenameTarget(null);
      setGames((prev) =>
        prev.map((item) =>
          item.access === "owner" && item.gameId === game.gameId
            ? { ...item, title: receipt.title, savedAt: receipt.savedAt }
            : item,
        ),
      );
      setStatus(`Renamed to “${receipt.title}”.`);
    }, true);
  }

  async function runDuplicate(game: OwnedEntry) {
    const sig = `duplicate:${game.gameId}`;
    await runRowAction(async (context, signal) => {
      const receipt = await client.duplicateGame(
        context,
        { gameId: game.gameId, operationId: stableOpId(sig) },
        signal,
      );
      clearOpRetry(sig);
      if (scope === "owned") {
        setAttempt((n) => n + 1);
        setStatus(`Duplicated “${receipt.title}”.`);
      } else {
        setCounts((prev) =>
          prev ? { ...prev, active: prev.active + 1 } : prev,
        );
        setStatus(`Duplicated “${receipt.title}” to My games.`);
      }
    });
  }

  async function runArchive(game: OwnedEntry, fromDialog: boolean) {
    const sig = `archive:${game.gameId}`;
    await runRowAction(async (context, signal) => {
      await client.setArchived(
        context,
        { gameId: game.gameId, archived: true, operationId: stableOpId(sig) },
        signal,
      );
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
    }, fromDialog);
  }

  async function runRestore(game: OwnedEntry) {
    const sig = `restore:${game.gameId}`;
    await runRowAction(async (context, signal) => {
      await client.setArchived(
        context,
        { gameId: game.gameId, archived: false, operationId: stableOpId(sig) },
        signal,
      );
      clearOpRetry(sig);
      setGames((prev) => prev.filter((item) => item.gameId !== game.gameId));
      setCounts((prev) =>
        prev
          ? {
              active: prev.active + 1,
              archived: Math.max(0, prev.archived - 1),
            }
          : prev,
      );
      setStatus(`Restored “${game.title}” to My games.`);
    });
  }

  async function runDelete(game: OwnedEntry) {
    const sig = `delete:${game.gameId}`;
    await runRowAction(async (context, signal) => {
      try {
        await client.deleteGame(
          context,
          { gameId: game.gameId, operationId: stableOpId(sig) },
          signal,
        );
      } catch (err) {
        if (!isGameNotFoundError(err)) throw err;
      }
      clearOpRetry(sig);
      if (accountUsername) clearSavedGameStorage(accountUsername, game.gameId);
      setDeleteTarget(null);
      setGames((prev) => prev.filter((item) => item.gameId !== game.gameId));
      setAttempt((n) => n + 1);
      setStatus(`Deleted “${game.title}”.`);
    }, true);
  }

  const scopeStale = loadedScope !== scope;
  const subDialogOpen =
    renameTarget !== null || archiveTarget !== null || deleteTarget !== null;
  const disabled = busy || actionPending;
  const rowsBlocked = disabled || loading || scopeStale;
  const searchLabel =
    scope === "public" ? "Search by game or owner" : "Search saved games";

  return (
    <>
      <Dialog.Root
        open
        onOpenChange={(open) => {
          if (!open && !disabled && !subDialogOpen) onClose();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content
            className="dialog-card game-browser"
            onCloseAutoFocus={onCloseAutoFocus}
          >
            <div className="saved-games-title">
              <Dialog.Title className="dialog-title">Open game</Dialog.Title>
              <Dialog.Close className="button button-quiet" disabled={disabled}>
                Close
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">
              Browse your active and archived games, or view completed public
              games from other members.
            </Dialog.Description>
            <div
              className="saved-game-scopes"
              role="group"
              aria-label="Game list filter"
            >
              <button
                type="button"
                className="button button-secondary"
                aria-pressed={scope === "owned"}
                disabled={disabled}
                onClick={() => switchScope("owned")}
              >
                My games
                {counts !== null && (
                  <span className="saved-game-count">{counts.active}</span>
                )}
              </button>
              <button
                type="button"
                className="button button-secondary"
                aria-pressed={scope === "archived"}
                disabled={disabled}
                onClick={() => switchScope("archived")}
              >
                Archived
                {counts !== null && (
                  <span className="saved-game-count">{counts.archived}</span>
                )}
              </button>
              <button
                type="button"
                className="button button-secondary"
                aria-pressed={scope === "public"}
                disabled={disabled}
                onClick={() => switchScope("public")}
              >
                Public games
              </button>
            </div>
            <input
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={search}
              disabled={disabled}
              onChange={(event) => {
                setSearch(event.currentTarget.value);
                setNext(null);
                setError("");
                setStatus("");
              }}
            />
            {busy && <p role="status">Opening game…</p>}
            {status && !busy && <p role="status">{status}</p>}
            {(error || failure) && <p role="alert">{error || failure}</p>}
            {error && (
              <button
                type="button"
                className="button button-secondary"
                disabled={disabled}
                onClick={() => {
                  setError("");
                  setAttempt((n) => n + 1);
                }}
              >
                Retry search
              </button>
            )}
            {(loading || scopeStale) && !error && (
              <p role="status">Finding games…</p>
            )}
            {!loading && !scopeStale && !error && games.length === 0 && (
              <p role="status">
                {search.trim()
                  ? "No games match your search."
                  : scope === "archived"
                    ? "No archived games."
                    : scope === "public"
                      ? "No public games available."
                      : "No saved games yet."}
              </p>
            )}
            {!loading && !scopeStale && games.length > 0 && (
              <ul
                className="saved-game-results"
                aria-label={
                  loadedScope === "owned"
                    ? "My games"
                    : loadedScope === "archived"
                      ? "Archived games"
                      : "Public games"
                }
              >
                {games.map((game) =>
                  loadedScope === "public" || game.access === "public" ? (
                    game.access === "public" ? (
                      <PublicGameRow
                        key={game.gameId}
                        game={game}
                        onOpen={onOpen}
                        disabled={rowsBlocked}
                      />
                    ) : null
                  ) : (
                    <OwnedGameRow
                      key={game.gameId}
                      game={game}
                      archived={loadedScope === "archived"}
                      disabled={rowsBlocked}
                      onOpen={onOpen}
                      onRename={(entry) => {
                        setDialogError("");
                        setRenameTarget(entry);
                      }}
                      onDuplicate={(entry) => void runDuplicate(entry)}
                      onArchive={(entry) => {
                        if (entry.visibility === "public") {
                          setDialogError("");
                          setArchiveTarget(entry);
                        } else {
                          void runArchive(entry, false);
                        }
                      }}
                      onRestore={(entry) => void runRestore(entry)}
                      onDelete={(entry) => {
                        setDialogError("");
                        setDeleteTarget(entry);
                      }}
                    />
                  ),
                )}
              </ul>
            )}
            {!loading && !scopeStale && next && (
              <button
                type="button"
                className="button button-secondary"
                disabled={rowsBlocked || loadingMore}
                onClick={loadMore}
              >
                {loadingMore ? "Loading…" : "More games"}
              </button>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <RenameGameDialog
        open={renameTarget !== null}
        initialTitle={renameTarget?.title ?? ""}
        pending={actionPending}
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

      <ArchiveGameDialog
        target={archiveTarget}
        dirty={false}
        isPublic={archiveTarget?.visibility === "public"}
        pending={actionPending}
        error={dialogError}
        onCancel={() => {
          setArchiveTarget(null);
          setDialogError("");
        }}
        onArchive={() => {
          if (archiveTarget) void runArchive(archiveTarget, true);
        }}
      />

      <DeleteGameDialog
        target={deleteTarget}
        pending={actionPending}
        error={dialogError}
        onCancel={() => {
          setDeleteTarget(null);
          setDialogError("");
        }}
        onConfirm={() => {
          if (deleteTarget) void runDelete(deleteTarget);
        }}
      />
    </>
  );
}

export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Check your connection and try again.";
}

export function CopyRunDialog({
  prepare,
  send,
  onClose,
}: {
  prepare: (visibility: Visibility) => PreparedMutation;
  send: (mutation: PreparedMutation) => Promise<void>;
  onClose: () => void;
}) {
  const [request, setRequest] = useState<PreparedMutation>();
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function copy(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const mutation = request ?? prepare(visibility);
      setRequest(mutation);
      await send(mutation);
    } catch (error) {
      setError(errorText(error));
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-card">
          <Dialog.Title className="dialog-title">Copy run</Dialog.Title>
          <Dialog.Description className="dialog-description">
            Start an independent game with this run and its settings.
          </Dialog.Description>
          <form className="game-form" onSubmit={(event) => void copy(event)}>
            <AudienceFields
              visibility={visibility}
              onChange={setVisibility}
              disabled={Boolean(request)}
            />
            {error && <p role="alert">{error}</p>}
            <div className="dialog-actions">
              <Dialog.Close className="button button-secondary" disabled={busy}>
                Cancel
              </Dialog.Close>
              <button
                className="button button-primary"
                type="submit"
                disabled={busy}
              >
                {busy ? "Copying…" : request ? "Retry copy" : "Copy run"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
