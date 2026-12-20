import { useEffect, useEffectEvent, useRef, useState } from "react";
import { reportUnauthenticated } from "../../auth/client";
import { GamesError } from "../../games/client";
import { operationId } from "../../games/revision-client";
import type { Revision } from "../../games/revision-client";
import { useDraftMenuOpen } from "../shell";
import { message } from "./helpers";
import type { Client } from "./helpers";

type Game = Awaited<ReturnType<Client["audience"]>>;
type Change = {
  game: Game;
  retrying: boolean;
  // A revision means publish and share. Otherwise revoke all links.
  revision: Revision | undefined;
  id: string;
};
type Share = {
  game: Game;
  revision: Revision;
  id: string;
  published: boolean;
};

const changed =
  "This game changed in another tab. Check who can open it, then try again.";
const failed = "Couldn't check who can open this game.";
const partial =
  "This game is now public, but the revision isn't shared. Select Share revision to try again.";
const uncertain =
  "This game is now public, but Studio couldn't confirm whether the revision is shared.";

function different(a: Game, b: Game) {
  return (
    a.visibility !== b.visibility ||
    a.visibilityRevision !== b.visibilityRevision
  );
}

function conflict(err: unknown) {
  return (
    err instanceof GamesError &&
    (err.code === "game_audience_changed" ||
      err.code === "game_revision_conflict")
  );
}

function definiteRejection(err: unknown) {
  return (
    err instanceof GamesError &&
    err.status >= 400 &&
    err.status < 500 &&
    ![401, 408, 429].includes(err.status)
  );
}

export function useSharing(
  client: Client,
  gameId: string | undefined,
  show: boolean,
  recovering: boolean,
  setRevisions: (rows: Revision[]) => void,
  recover: (error: unknown) => boolean,
) {
  const [game, setGame] = useState<Game & { unverified?: true }>();
  const [dialog, setDialog] = useState<Change>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState<boolean | Share>(false);
  // Switching revisions must never turn a lost response into a fresh write.
  const pending = useRef(new Map<string, Share>());
  const focus = useRef<"link" | "line" | "share" | "hide">("line");
  const line = useRef<HTMLParagraphElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const recovery = useRef<HTMLDivElement>(null);
  const privateButton = useRef<HTMLButtonElement>(null);
  const open = useDraftMenuOpen() && show;
  const lifetime = useRef(new AbortController());

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    pending.current.clear();
    setDialog(undefined);
    setGame(undefined);
    setError("");
    setStatus("");
    setBusy(false);
    setRetry(false);
    return () => controller.abort();
  }, [gameId, recovering]);

  function handleFailure(err: unknown) {
    if (err instanceof GamesError && err.status === 401)
      reportUnauthenticated();
    return recover(err);
  }

  async function read(id: string, signal: AbortSignal) {
    const current = await client.audience(id, signal);
    signal.throwIfAborted();
    if (current.archivedAt !== null)
      throw new GamesError(
        "game_archived",
        "This saved game is archived.",
        409,
      );
    return current;
  }

  // Commit the line and the links together. A replayed receipt describes a
  // past write, not necessarily the audience that can use the links now.
  async function refresh(
    id: string,
    signal: AbortSignal,
    notice = "",
    share?: Share,
  ) {
    // Compare and fork only need the revision list. The access check can
    // fail independently, including when the original Studio runs are offline.
    const [access, list] = await Promise.allSettled([
      read(id, signal),
      client.list(id, signal),
    ]);
    if (signal.aborted) return;
    setDialog(undefined);
    if (list.status === "fulfilled") setRevisions(list.value);
    else if (handleFailure(list.reason)) return;
    if (access.status === "fulfilled" && list.status === "fulfilled") {
      setGame(access.value);
      setError(notice);
      return { current: access.value, rows: list.value };
    }
    if (access.status === "rejected" && handleFailure(access.reason)) return;
    const current = access.status === "fulfilled" ? access.value : undefined;
    if (share?.published && (!current || !different(share.game, current))) {
      setGame({ ...(current ?? share.game), unverified: true });
      setError(uncertain);
    } else {
      setGame(undefined);
      setError(failed);
    }
    setRetry(
      share && pending.current.get(share.revision.id) === share ? share : true,
    );
  }

  async function run(
    work: (id: string, signal: AbortSignal) => Promise<void>,
    retryOnReadFailure: boolean | Share = true,
  ) {
    if (!gameId || recovering || busy) return;
    const { signal } = lifetime.current;
    setBusy(true);
    setError("");
    setStatus("");
    setRetry(false);
    try {
      await work(gameId, signal);
    } catch (err) {
      if (signal.aborted || handleFailure(err)) return;
      if (conflict(err)) {
        await refresh(gameId, signal, changed);
      } else {
        setDialog(undefined);
        setGame(undefined);
        setError(failed);
        setRetry(retryOnReadFailure);
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const onOpen = useEffectEvent(
    () =>
      void run(async (id, signal) => {
        setGame(undefined);
        await refresh(id, signal);
      }),
  );
  useEffect(() => {
    if (open && gameId && !recovering) onOpen();
  }, [open, gameId, recovering]);

  async function sendShare(request: Share, signal: AbortSignal) {
    const { game: audience, revision, id, published } = request;
    const { gameId } = audience;
    pending.current.set(revision.id, request);
    let failure: unknown;
    try {
      await client.share(gameId, revision, audience.visibilityRevision, id);
      signal.throwIfAborted();
      pending.current.delete(revision.id);
    } catch (err) {
      if (signal.aborted || handleFailure(err)) return;
      if (definiteRejection(err)) pending.current.delete(revision.id);
      if (conflict(err)) throw err;
      failure = err;
    }
    const snapshot = await refresh(gameId, signal, "", request);
    if (!snapshot) return;
    const row = snapshot.rows.find((row) => row.id === revision.id);
    if (different(audience, snapshot.current) || !row) {
      pending.current.delete(revision.id);
      setError(changed);
    } else if (row.shared !== revision.shared) {
      pending.current.delete(revision.id);
      setStatus(row.shared ? "Revision shared" : "Sharing stopped");
      if (published) focus.current = "link";
    } else {
      setError(published ? partial : failure ? message(failure) : changed);
      setRetry(pending.current.get(revision.id) ?? false);
    }
  }

  function begin(revision?: Revision) {
    if (!game) return;
    void run(async (id, signal) => {
      const current = await read(id, signal);
      if (different(current, game)) {
        pending.current.clear();
        await refresh(id, signal, changed);
        return;
      }
      if (!revision || current.visibility === "private") {
        focus.current = revision ? "share" : "hide";
        setDialog({
          game: current,
          revision,
          id: operationId(),
          retrying: false,
        });
        return;
      }
      const previous = pending.current.get(revision.id);
      await sendShare(
        previous &&
          previous.revision.shared === revision.shared &&
          !different(previous.game, current)
          ? previous
          : { game: current, revision, id: operationId(), published: false },
        signal,
      );
    });
  }

  function confirm() {
    if (!dialog) return;
    void run(async (id, signal) => {
      const { game: before, revision } = dialog;
      const target = revision ? "public" : "private";
      let receipt;
      try {
        receipt = await client.setVisibility(before, target, dialog.id);
        signal.throwIfAborted();
      } catch (err) {
        if (signal.aborted || handleFailure(err)) return;
        if (conflict(err)) throw err;
        if (definiteRejection(err)) {
          await refresh(id, signal, message(err));
        } else {
          setDialog({ ...dialog, retrying: true });
          setError(message(err));
        }
        return;
      }
      const expected = { ...before, ...receipt };
      if (!revision) {
        const snapshot = await refresh(id, signal);
        if (!snapshot) return;
        if (different(expected, snapshot.current)) setError(changed);
        else {
          pending.current.clear();
          setStatus("Game is private");
          focus.current = "line";
        }
        return;
      }
      // A retry can return an earlier publish receipt even after revocation.
      if (dialog.retrying) {
        const current = await read(id, signal);
        if (different(expected, current)) {
          await refresh(id, signal, changed);
          return;
        }
      }
      await sendShare(
        { game: expected, revision, id: operationId(), published: true },
        signal,
      );
    });
  }

  function cancel() {
    void run(async (id, signal) => {
      await refresh(id, signal);
    });
  }

  function tryAgain() {
    void run(async (id, signal) => {
      const request = retry;
      if (typeof request === "boolean") {
        await refresh(id, signal);
        return;
      }
      if (different(request.game, await read(id, signal))) {
        pending.current.delete(request.revision.id);
        await refresh(id, signal, changed);
        return;
      }
      await sendShare(request, signal);
    }, retry);
  }

  function selectionChanged() {
    setStatus("");
    // A retry for a different revision could expose the wrong work. Keep the
    // request keyed by revision, but only offer to refresh unknown visibility.
    if (game && !game.unverified) {
      setError("");
      setRetry(false);
    } else if (retry) setRetry(true);
  }

  function restoreFocus() {
    const target = { line, link, share: shareButton, hide: privateButton }[
      focus.current
    ];
    const destination = [
      target.current,
      line.current,
      retryButton.current,
      recovery.current,
    ].find((element) => element?.isConnected && !element.matches(":disabled"));
    destination?.focus();
  }

  return {
    game,
    verified: !!game && !game.unverified,
    dialog,
    busy: busy || recovering,
    error,
    status,
    retry,
    line,
    link,
    shareButton,
    privateButton,
    retryButton,
    recovery,
    begin,
    confirm,
    cancel,
    tryAgain,
    selectionChanged,
    restoreFocus,
  };
}
