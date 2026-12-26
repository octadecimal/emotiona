import { Panel, panelClassName } from "@slotbench/ui/panel";
import { Button } from "@slotbench/ui/button";
import { useEffect, useRef, useState } from "react";
import { GamesError } from "../../games/client";
import { validGameId } from "../../games/ids";
import { operationId } from "../../games/revision-client";
import { untilTurnEnds } from "../../model/opening-turn";
import { Skeleton } from "@slotbench/ui/skeleton";
import { StatusIcon } from "@slotbench/ui/status";
import type { BeginOpening } from "../host";
import { clearSharedLink, message } from "./helpers";
import type { Client, PreviewOpen } from "./helpers";
import "./share.css";

const notFound = (error: unknown) =>
  error instanceof GamesError && error.status === 404;

type SharedRevision = Awaited<ReturnType<Client["revision"]>>;
type State =
  | { readonly kind: "loading" | "gone" | "dismissed" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "ready"; readonly revision: SharedRevision };

/** Reads the shared revision a Studio home link names, if it has one. */
export function useSharedRevision(client: Client) {
  const [link] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const gameId = query.get("studio-share");
    return gameId ? { gameId, revisionId: query.get("revision") } : null;
  });
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!link) return;
    if (!validGameId(link.gameId) || !validGameId(link.revisionId)) {
      setState({ kind: "gone" });
      return;
    }
    const abort = new AbortController();
    setState({ kind: "loading" });
    client.revision(link.gameId, link.revisionId, abort.signal).then(
      (revision) => {
        if (abort.signal.aborted) return;
        // The owner can always read it, so check what other members would get.
        setState(
          revision.shared ? { kind: "ready", revision } : { kind: "gone" },
        );
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        setState(
          notFound(error)
            ? { kind: "gone" }
            : { kind: "failed", error: message(error) },
        );
      },
    );
    return () => abort.abort();
  }, [client, link, attempt]);

  return {
    gameId: link?.gameId ?? "",
    state: link ? state : ({ kind: "dismissed" } satisfies State),
    retry: () => setAttempt((count) => count + 1),
    gone: () => setState({ kind: "gone" }),
    dismiss: () => {
      clearSharedLink();
      setState({ kind: "dismissed" });
    },
  };
}

export function SharedCard({
  client,
  shared,
  disabled,
  onOpening,
  open,
  onCopied,
}: {
  client: Client;
  shared: ReturnType<typeof useSharedRevision>;
  disabled: boolean;
  onOpening: BeginOpening;
  open: PreviewOpen;
  /** The copy is in the member's games, even if it doesn't open. */
  onCopied: () => void;
}) {
  const { gameId, state } = shared;
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState("");
  // The title can change on a reload, but one copy keeps the title it asked for.
  const request = useRef<{ title: string; key: string } | null>(null);

  async function copy(
    { id, name, game }: SharedRevision,
    trigger: HTMLElement,
  ) {
    setCopying(true);
    setError("");
    request.current ??= { title: game?.title ?? name, key: operationId() };
    const { title, key } = request.current;
    try {
      await untilTurnEnds(onOpening(trigger), async (turn) => {
        const copied = await client.copy(gameId, id, title, key);
        try {
          const saved = await client.load(copied, turn);
          if (turn.aborted) return;
          clearSharedLink();
          open(saved, turn);
        } finally {
          onCopied();
        }
      });
    } catch (err) {
      if (notFound(err)) shared.gone();
      else setError(message(err));
    } finally {
      setCopying(false);
    }
  }

  if (state.kind === "dismissed") return null;
  if (state.kind === "loading")
    return (
      <div className={panelClassName({ className: "studio-shared-card" })}>
        <Skeleton rows={2} showIcon={false} label="Loading the shared game" />
      </div>
    );
  if (state.kind === "ready") {
    const { revision } = state;
    const { game } = revision;
    return (
      <Panel className="studio-shared-card" aria-labelledby="shared-title">
        <div>
          <span className="ui-eyebrow">Shared with you</span>
          <h2 id="shared-title" className="ui-title">
            {game ? game.title : `Revision “${revision.name}”`}
          </h2>
          {game && (
            <p>
              Revision “{revision.name}” · from {game.owner}
            </p>
          )}
          <p className="ui-label">
            Includes the design and artwork. Results are not included.
          </p>
          {error && (
            <p className="studio-share-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={disabled || copying}
          onClick={(event) => void copy(revision, event.currentTarget)}
        >
          {copying ? "Copying…" : "Copy to your games"}
        </Button>
      </Panel>
    );
  }
  const failed = state.kind === "failed";
  return (
    <div
      className={panelClassName({ className: "studio-shared-card" })}
      role="status"
    >
      <StatusIcon status={failed ? "failed" : "attention"} />
      <div>
        <h2 className="ui-heading">
          {failed
            ? "The shared game could not be opened"
            : "This shared link no longer works"}
        </h2>
        <p className="ui-label">
          {failed
            ? state.error
            : "The owner may have stopped sharing it or made the game private. Ask them for a new link."}
        </p>
      </div>
      {failed && (
        <Button type="button" variant="secondary" onClick={shared.retry}>
          Try again
        </Button>
      )}
      <Button type="button" variant="secondary" onClick={shared.dismiss}>
        Dismiss
      </Button>
    </div>
  );
}
