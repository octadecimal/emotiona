import { useEffect, useEffectEvent, useId, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { FormEvent } from "react";
import type {
  GameEntry,
  GamesClient,
  PreparedMutation,
  Visibility,
} from "./client";
import type { GameSaveSnapshot, SaveController } from "./save-controller";

export type RecentGame = Awaited<ReturnType<GamesClient["recent"]>>[number] & {
  readonly detail?: string;
};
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
  recent = false,
  lead = false,
}: {
  game: GameEntry & {
    readonly lastOpenedAt?: number;
    readonly detail?: string;
  };
  onOpen: (id: string) => void;
  disabled: boolean;
  recent?: boolean;
  lead?: boolean;
}) {
  const owner = game.access === "owner";
  const visibility = owner ? game.visibility : "public";
  const seconds =
    game.lastOpenedAt ?? (owner ? game.savedAt : game.publicChangedAt);
  const date = new Date(seconds * 1000);
  const validDate = !Number.isNaN(date.getTime());
  return (
    <button
      type="button"
      className={`saved-game-row${lead ? " saved-game-lead" : ""}`}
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
        {(game.detail || !owner) && (
          <small>
            {game.detail}
            {game.detail && !owner ? " · " : ""}
            {!owner && "View only"}
          </small>
        )}
      </span>
      <span className="saved-game-date">
        {validDate && (
          <time dateTime={date.toISOString()}>{dates.format(date)}</time>
        )}
        <span>{recent && owner ? "Resume" : "Open"} →</span>
      </span>
    </button>
  );
}

export function RecentGames({
  games,
  onOpen,
  busy,
}: {
  games: readonly RecentGame[];
  onOpen: (id: string) => void;
  busy: boolean;
}) {
  if (!games.length) return null;
  return (
    <section className="recent-games" aria-labelledby="recent-games-title">
      <div className="saved-games-title">
        <h2 id="recent-games-title">Recent games</h2>
        <span>Last opened</span>
      </div>
      {games.map((game, index) => (
        <GameRow
          key={game.gameId}
          game={game}
          onOpen={onOpen}
          disabled={busy}
          recent
          lead={index === 0}
        />
      ))}
    </section>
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

export function SaveStatus({
  state,
  controller,
  actionTaken,
  sessionOnly,
}: {
  state: Extract<GameSaveSnapshot, { phase: "open" }>;
  controller: SaveController;
  actionTaken: () => void;
  sessionOnly: boolean;
}) {
  const [dialog, setDialog] = useState<"sharing" | "reload" | "copy" | null>(
    null,
  );
  const {
    issue,
    visibilityIssue,
    recoveryFailure,
    recovering,
    pendingVisibility,
  } = state;
  const visibility = state.game.visibility;
  const next = visibility === "public" ? "private" : "public";
  const currentAudience =
    issue?.kind === "audience-review" && issue.action === "run"
      ? issue.current
      : null;
  const canPublish = state.editable && issue?.kind !== "content-conflict";
  function copyConflict() {
    void controller.copyConflict().then((ok) => {
      if (ok) actionTaken();
    });
  }
  return (
    <aside className="saved-work-notice" aria-label="Game saving and sharing">
      <div className="saved-status-line">
        <span role="status">
          {sessionOnly
            ? `${state.symbolsSupported ? "Game" : "Fixed-payout game"} ${state.saveStatus.toLowerCase()}`
            : state.saveStatus}
        </span>
        {sessionOnly && <span role="status">Session-only symbol changes</span>}
        <span role="status">
          {visibility === "public" ? "Public" : "Private"}
        </span>
        {pendingVisibility && (
          <span role="status">
            {visibilityIssue?.kind === "not-saved"
              ? `Change to ${pendingVisibility} is unconfirmed`
              : `Making ${pendingVisibility}…`}
          </span>
        )}
        <button
          type="button"
          className="button button-secondary"
          disabled={
            recovering ||
            pendingVisibility !== null ||
            (next === "public" && !canPublish)
          }
          onClick={() => setDialog("sharing")}
        >
          Make {next}
        </button>
      </div>
      {(issue || visibilityIssue || recoveryFailure) && (
        <>
          {issue && <p role="alert">{issue.message}</p>}
          {visibilityIssue && visibilityIssue !== issue && (
            <p role="alert">{visibilityIssue.message}</p>
          )}
          {recoveryFailure && <p role="alert">{recoveryFailure}</p>}
          {issue?.kind === "content-conflict" && (
            <div className="saved-status-line">
              {state.pendingCount > 0 && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={recovering}
                  onClick={() => {
                    if (sessionOnly) setDialog("copy");
                    else copyConflict();
                  }}
                >
                  Save as private copy
                </button>
              )}
              <button
                type="button"
                className="button button-secondary"
                disabled={recovering}
                onClick={() => setDialog("reload")}
              >
                Reload latest
              </button>
            </div>
          )}
          {currentAudience && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => controller.reviewAudience(currentAudience)}
            >
              Save to current {currentAudience.visibility} audience
            </button>
          )}
          {(issue?.kind === "not-saved" ||
            visibilityIssue?.kind === "not-saved") && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void controller.retry()}
            >
              Retry save
            </button>
          )}
        </>
      )}
      {dialog && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay" />
            <Dialog.Content className="dialog-card">
              <Dialog.Title className="dialog-title">
                {dialog === "reload"
                  ? "Discard pending changes?"
                  : dialog === "copy"
                    ? "Save fixed-payout changes as a private copy?"
                    : `Make game ${next}?`}
              </Dialog.Title>
              <Dialog.Description className="dialog-description">
                {dialog === "reload"
                  ? "Reloading replaces your pending changes with the latest saved version."
                  : dialog === "copy"
                    ? "The copy includes pending fixed-payout changes and saved runs."
                    : next === "public"
                      ? "Signed-in members will be able to view and copy all completed runs and future saved runs, including diagnostics and swaps. Drafts stay private."
                      : "Other members will lose access to this game. Copies they already made remain independent."}
                {sessionOnly &&
                  dialog !== "sharing" &&
                  " Continuing clears your session-only Symbol drafts and runs."}
              </Dialog.Description>
              <div className="dialog-actions">
                <Dialog.Close className="button button-secondary">
                  Cancel
                </Dialog.Close>
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => {
                    setDialog(null);
                    if (dialog === "reload")
                      void controller.reloadLatest(true).then((ok) => {
                        if (ok) actionTaken();
                      });
                    else if (dialog === "copy") copyConflict();
                    else controller.setVisibility(next);
                  }}
                >
                  {dialog === "reload"
                    ? "Discard and reload"
                    : dialog === "copy"
                      ? "Save private copy"
                      : `Make ${next}`}
                </button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </aside>
  );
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
