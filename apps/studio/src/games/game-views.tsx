import { useEffect, useEffectEvent, useId, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { FormEvent } from "react";
import type {
  GameEntry,
  GamesClient,
  PreparedMutation,
  Visibility,
} from "./client";

const dates = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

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

function GameRow({
  game,
  onOpen,
  disabled,
}: {
  game: GameEntry;
  onOpen: (id: string) => void;
  disabled: boolean;
}) {
  const owner = game.access === "owner";
  const visibility = owner ? game.visibility : "public";
  const seconds = owner ? game.savedAt : game.publicChangedAt;
  const date = new Date(seconds * 1000);
  const validDate = !Number.isNaN(date.getTime());
  return (
    <button
      type="button"
      className="saved-game-row"
      onClick={() => onOpen(game.gameId)}
      disabled={disabled}
    >
      <span className="saved-game-info">
        <span className="saved-game-identity">
          <strong>{game.title}</strong>
          <span className="saved-visibility">
            {visibility === "public" ? "Public" : "Private"}
          </span>
        </span>
        <small>
          {game.owner} · {game.gameId.slice(0, 8)}
        </small>
        {!owner && <small>View only</small>}
      </span>
      <span className="saved-game-date">
        {validDate && (
          <time dateTime={date.toISOString()}>{dates.format(date)}</time>
        )}
        <span>Open →</span>
      </span>
    </button>
  );
}

type Page = Awaited<ReturnType<GamesClient["list"]>>;
export function GameBrowser({
  client,
  connect,
  onOpen,
  onClose,
  onCloseAutoFocus,
  busy,
  failure,
}: {
  client: GamesClient;
  connect: (signal: AbortSignal) => Promise<string>;
  onOpen: (id: string) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
  busy: boolean;
  failure: string | null;
}) {
  const [scope, setScope] = useState<"owned" | "public">("owned");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [cursor, setCursor] = useState<NonNullable<Page["next"]>>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const getContext = useEffectEvent(connect);
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const context = await getContext(abort.signal);
        const result = await client.list(
          context,
          scope,
          {
            ...(search.trim() && { search: search.trim() }),
            ...(cursor && { after: cursor }),
          },
          abort.signal,
        );
        if (!abort.signal.aborted)
          setPage((previous) =>
            cursor && previous
              ? {
                  games: [...previous.games, ...result.games],
                  next: result.next,
                }
              : result,
          );
      } catch (error) {
        if (!abort.signal.aborted) setError(errorText(error));
      }
    }
    const timer = window.setTimeout(() => void load(), search ? 150 : 0);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [client, scope, search, cursor, attempt]);

  function reset() {
    setPage(null);
    setCursor(undefined);
    setError("");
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
        <Dialog.Content
          className="dialog-card game-browser"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <div className="saved-games-title">
            <Dialog.Title className="dialog-title">Open game</Dialog.Title>
            <Dialog.Close className="button button-quiet" disabled={busy}>
              Close
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">
            Browse your own games and completed public games from other members.
          </Dialog.Description>
          <div className="saved-game-scopes">
            <button
              type="button"
              className="button button-secondary"
              aria-pressed={scope === "owned"}
              disabled={busy}
              onClick={() => {
                if (scope !== "owned") {
                  setScope("owned");
                  reset();
                }
              }}
            >
              My games
            </button>
            <button
              type="button"
              className="button button-secondary"
              aria-pressed={scope === "public"}
              disabled={busy}
              onClick={() => {
                if (scope !== "public") {
                  setScope("public");
                  reset();
                }
              }}
            >
              Public games
            </button>
          </div>
          <input
            type="search"
            aria-label="Search by game or owner"
            placeholder="Search by game or owner"
            value={search}
            disabled={busy}
            onChange={(event) => {
              setSearch(event.currentTarget.value);
              reset();
            }}
          />
          {busy && <p role="status">Opening game…</p>}
          {(error || failure) && <p role="alert">{error || failure}</p>}
          {error && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setError("");
                setAttempt(attempt + 1);
              }}
            >
              Retry search
            </button>
          )}
          {!page && !error && <p role="status">Finding games…</p>}
          {page?.games.length === 0 && (
            <p role="status">No games match your search.</p>
          )}
          <div className="saved-game-results">
            {page?.games.map((game) => (
              <GameRow
                key={game.gameId}
                game={game}
                onOpen={onOpen}
                disabled={busy}
              />
            ))}
          </div>
          {page?.next && (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy || page.next === cursor}
              onClick={() => {
                if (page.next) setCursor(page.next);
              }}
            >
              More games
            </button>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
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
