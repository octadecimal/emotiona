import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { reportUnauthenticated } from "../auth/client";
import type { SessionGame } from "../session";
import { validGameId } from "../targets/service";
import { initialSpec } from "../workspace";
import type { SavedWorkspace } from "../workspace";
import {
  createGamesClient,
  GamesError,
  isSessionFailure,
  listRuns,
} from "./client";
import type {
  OwnerGame,
  PreparedMutation,
  PublicGame,
  Visibility,
} from "./client";
import { errorText } from "./game-views";
import { SaveController } from "./save-controller";
import type { GameSaveSnapshot } from "./save-controller";
import { bindSaveLifecycle } from "./save-lifecycle";

type OpenOwner = Extract<GameSaveSnapshot, { phase: "open" }>;
type Entry =
  | {
      readonly kind: "owner";
      readonly game: SessionGame;
      readonly initial: OpenOwner;
    }
  | {
      readonly kind: "reader";
      readonly game: SessionGame;
      readonly detail: PublicGame;
      readonly context: string;
    };

export interface RecoveryAccess {
  lock: () => boolean;
  resume: (account: string) => Promise<boolean>;
  abandon: () => void;
}

function sessionGame(game: OwnerGame | PublicGame): SessionGame {
  return { id: game.gameId, name: game.title, kind: "personal" };
}

export function linkedGame(pathname: string) {
  const id = pathname.startsWith("/games/") ? pathname.slice(7) : null;
  return validGameId(id) ? id : null;
}

export function clearSavedGameStorage(owner: string, gameId: string) {
  const previewKey = `emotiona:studio-preview:${owner}`;
  try {
    localStorage.removeItem(`emotiona:studio:revision:${owner}:${gameId}`);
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

function unavailable(error: unknown) {
  return error instanceof GamesError && error.code === "game_not_found";
}

export function useSavedGames(
  username: string | undefined,
  enabled: boolean,
  onOpened: (gameId: string) => void,
  onLostAccess: (gameId: string) => void,
  registerRecovery: ((access: RecoveryAccess | null) => void) | undefined,
) {
  const [client] = useState(() =>
    createGamesClient((path, init) => fetch(path, init), { reels: true }),
  );
  const [controller] = useState(
    () => new SaveController(client, { initialSpec }),
  );
  const [entry, setEntry] = useState<Entry | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copyRunId, setCopyRunId] = useState<string | null>(null);
  const opening = useRef<AbortController | null>(null);
  const readerAbort = useRef<AbortController | null>(null);
  const readerPosition = useRef<{
    id: string;
    viewed: string | null;
    flight: Promise<unknown>;
  }>({
    id: "",
    viewed: null,
    flight: Promise.resolve(),
  });
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const navigateLostAccess = useEffectEvent(onLostAccess);

  useEffect(() => {
    if (!enabled) return;
    const unbind = bindSaveLifecycle(controller);
    return () => {
      unbind();
      opening.current?.abort();
      opening.current = null;
      readerAbort.current?.abort();
      controller.clear();
    };
  }, [controller, enabled]);

  useEffect(() => {
    if (!enabled || !registerRecovery) return;
    registerRecovery({
      lock: () => {
        if (controller.getSnapshot().phase !== "locked") controller.lock();
        return controller.getSnapshot().phase === "locked";
      },
      resume: async (account) => {
        const resumed = await controller.resume(account);
        if (resumed) void controller.retry();
        return resumed;
      },
      abandon: () => controller.clear(),
    });
    return () => registerRecovery(null);
  }, [controller, enabled, registerRecovery]);

  useEffect(() => {
    if (state.phase === "locked" || state.phase === "signed-out")
      reportUnauthenticated();
  }, [state.phase]);

  function connect(signal: AbortSignal) {
    if (!username) return Promise.reject(new Error("Sign in to open games."));
    return client.connect(username, signal);
  }

  const reader = entry?.kind === "reader" ? entry : null;
  function loseReaderAccess(gameId: string) {
    readerAbort.current?.abort();
    setCopyRunId(null);
    setEntry((current) => (current?.game.id === gameId ? null : current));
    setFailure("This game is no longer available.");
    onLostAccess(gameId);
  }

  const readerFailed = useEffectEvent((error: unknown, id: string) => {
    if (unavailable(error)) {
      readerAbort.current?.abort();
      setCopyRunId(null);
      setEntry(null);
      setFailure("This game is no longer available.");
      navigateLostAccess(id);
    } else if (isSessionFailure(error)) reportUnauthenticated();
    else setFailure(errorText(error));
  });

  useEffect(() => {
    if (!reader) return;
    const { context, game } = reader;
    const abort = new AbortController();
    readerAbort.current = abort;
    let attempt: AbortController | undefined;
    function revalidate() {
      attempt?.abort();
      attempt = new AbortController();
      const { signal } = attempt;
      void client.detail(context, game.id, "detail", signal).then(
        (latest) => {
          if (signal.aborted || abort.signal.aborted) return;
          if (latest.access !== "public") {
            readerFailed(
              new GamesError("game_not_found", "Access changed.", 404),
              game.id,
            );
          } else if (latest.publicRevision !== reader?.detail.publicRevision) {
            setCopyRunId(null);
            setEntry({
              kind: "reader",
              context,
              game: sessionGame(latest),
              detail: latest,
            });
          }
        },
        (error: unknown) => {
          if (!signal.aborted && !abort.signal.aborted)
            readerFailed(error, game.id);
        },
      );
    }
    function visible() {
      if (document.visibilityState === "visible") revalidate();
    }
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", visible);
    return () => {
      abort.abort();
      attempt?.abort();
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [client, reader]);

  function installOwner(navigate = true) {
    const latest = controller.getSnapshot();
    if (latest.phase !== "open") return false;
    setCopyRunId(null);
    setEntry({
      kind: "owner",
      game: sessionGame(latest.game),
      initial: latest,
    });
    if (navigate) onOpened(latest.game.gameId);
    return true;
  }

  async function open(gameId: string) {
    if (!enabled || !username || !validGameId(gameId)) return false;
    return attempt(async (signal) => {
      const context = await connect(signal);
      const detail = await client.detail(context, gameId, "detail", signal);
      if (signal.aborted) return false;
      if (detail.access === "owner") {
        const opened = await controller.open(username, gameId);
        if (!signal.aborted && opened) return installOwner();
        return false;
      }
      if (!(await controller.leave()) || signal.aborted) return false;
      const opened = await client.detail(context, gameId, "open", signal);
      if (signal.aborted || opened.access !== "public") return false;
      readerPosition.current = {
        id: gameId,
        viewed: opened.readerRunId,
        flight: Promise.resolve(),
      };
      setEntry({
        kind: "reader",
        context,
        game: sessionGame(opened),
        detail: opened,
      });
      setCopyRunId(null);
      onOpened(gameId);
      return true;
    });
  }

  async function attempt(operation: (signal: AbortSignal) => Promise<boolean>) {
    opening.current?.abort();
    const abort = new AbortController();
    opening.current = abort;
    setFailure(null);
    setPending(true);
    try {
      return await operation(abort.signal);
    } catch (error) {
      if (abort.signal.aborted) return false;
      if (isSessionFailure(error)) reportUnauthenticated();
      else setFailure(errorText(error));
      return false;
    } finally {
      if (opening.current === abort) {
        opening.current = null;
        setPending(false);
      }
    }
  }

  const openLinkedGame = useEffectEvent((id: string) => open(id));
  useEffect(() => {
    if (!enabled) return;
    const id = linkedGame(window.location.pathname);
    let active = true;
    if (id)
      queueMicrotask(() => {
        if (active) void openLinkedGame(id);
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  async function create(title: string, visibility: Visibility) {
    if (!username) return false;
    return attempt(
      async (signal) =>
        (await controller.create(username, title, visibility)) &&
        !signal.aborted &&
        installOwner(),
    );
  }

  function retryOpen() {
    return attempt(
      async (signal) =>
        (await controller.retryOpen()) && !signal.aborted && installOwner(),
    );
  }

  async function leave(discard = false) {
    if (!(await controller.leave(discard))) return false;
    opening.current?.abort();
    readerAbort.current?.abort();
    setEntry(null);
    setFailure(null);
    return true;
  }

  function createReaderWorkspace(
    current: NonNullable<typeof reader>,
  ): SavedWorkspace {
    const { context, detail, game } = current;
    const read = async <Result>(
      request: () => Promise<Result>,
      signal: AbortSignal,
    ) => {
      try {
        return await request();
      } catch (error) {
        if (signal.aborted) return null;
        if (unavailable(error)) loseReaderAccess(game.id);
        else if (isSessionFailure(error)) reportUnauthenticated();
        else throw error;
        return null;
      }
    };
    return {
      owner: detail.owner,
      visibility: "public",
      editable: false,
      view: "run",
      selectedRunId: detail.readerRunId,
      draft: null,
      readRuns: (signal) =>
        read(
          () =>
            listRuns(client, context, game.id, detail.publicRevision, signal),
          signal,
        ),
      readRun: (id, signal) =>
        read(
          () => client.run(context, game.id, id, detail.publicRevision, signal),
          signal,
        ),
      select: () => true,
      onViewed: (id) => {
        const position = readerPosition.current;
        if (position.id !== game.id || position.viewed === id) return;
        position.viewed = id;
        const signal = readerAbort.current?.signal;
        if (!signal) return;
        position.flight = position.flight
          .then(async () => {
            if (
              signal.aborted ||
              readerPosition.current !== position ||
              position.viewed !== id
            )
              return;
            await read(
              () => client.position(context, game.id, id, signal),
              signal,
            );
          })
          .catch((error: unknown) => {
            if (!signal.aborted) {
              if (position.viewed === id) position.viewed = null;
              setFailure(errorText(error));
            }
          });
      },
      onCopy: setCopyRunId,
    };
  }

  function createOwnerWorkspace(initial: OpenOwner): SavedWorkspace {
    const current =
      state.phase === "open" && state.game.gameId === initial.game.gameId
        ? state
        : initial;
    return {
      owner: current.game.owner,
      visibility: current.game.visibility,
      editable: current.editable,
      view: current.selection.view,
      selectedRunId: current.selection.selectedRunId,
      activeModel: current.selection.activeModel,
      draft: current.draft,
      fixedDraftWritable: current.draftStatus === "ready",
      symbolDraft: current.symbolDraft,
      symbolDraftWritable: current.symbolDraftStatus === "ready",
      symbolsSupported: current.symbolsSupported,
      reelsSupported: current.reelsSupported,
      reelDraft: current.reelDraft,
      reelDraftWritable: current.reelDraftStatus === "ready",
      readRuns: (signal) => controller.readRuns(signal),
      readRun: async (id, signal) => {
        await controller.flush();
        return signal.aborted ? null : controller.readRun(id, signal);
      },
      select: (selection) => !current.editable || controller.select(selection),
      updateDraft: (draft) => controller.updateDraft(draft),
      updateSymbolDraft: (draft) => controller.updateSymbolDraft(draft),
      updateReelDraft: (draft) => controller.updateReelDraft(draft),
      appendRun: (input) => controller.appendRun(input),
      replaceSwaps: (input) => controller.replaceSwaps(input),
      flush: () => {
        void controller.flush();
      },
    };
  }

  const liveEntry: Entry | null =
    entry?.kind === "owner" &&
    state.phase === "open" &&
    state.game.gameId === entry.game.id
      ? entry.game.name === state.game.title
        ? entry
        : { ...entry, game: sessionGame(state.game) }
      : entry;

  const workspace =
    liveEntry?.kind === "owner"
      ? createOwnerWorkspace(liveEntry.initial)
      : reader
        ? createReaderWorkspace(reader)
        : undefined;

  function renameCurrent(title: string, operationId?: string) {
    return controller.rename(title, operationId);
  }

  async function setCurrentArchived(
    archived: boolean,
    options?: { readonly operationId?: string; readonly discard?: boolean },
  ) {
    const before = controller.getSnapshot();
    const receipt = await controller.setArchived(archived, options);
    const after = controller.getSnapshot();
    if (
      receipt &&
      before.phase === "open" &&
      after.phase === "open" &&
      after.epoch !== before.epoch
    ) {
      installOwner(false);
    }
    return receipt;
  }

  async function duplicateCurrent(options?: {
    readonly title?: string;
    readonly visibility?: Visibility;
    readonly operationId?: string;
  }) {
    const receipt = await controller.duplicate(options);
    if (!receipt) return null;
    setCopyRunId(null);
    await open(receipt.gameId);
    return receipt;
  }

  async function deleteCurrent(operationId?: string) {
    const receipt = await controller.deleteCurrent(operationId);
    if (!receipt) return null;
    if (username) clearSavedGameStorage(username, receipt.gameId);
    opening.current?.abort();
    readerAbort.current?.abort();
    setCopyRunId(null);
    setEntry(null);
    setFailure(null);
    return receipt;
  }

  async function copy(mutation: PreparedMutation) {
    const signal = readerAbort.current?.signal;
    if (!signal || signal.aborted) return;
    try {
      const receipt = await client.send(mutation, signal);
      if (!signal.aborted) {
        setCopyRunId(null);
        await open(receipt.gameId);
      }
    } catch (error) {
      if (signal.aborted) return;
      if (isSessionFailure(error)) reportUnauthenticated();
      else if (reader && unavailable(error)) loseReaderAccess(reader.game.id);
      else throw error;
    }
  }

  return {
    client,
    controller,
    connect,
    entry: liveEntry,
    workspace,
    state,
    reader,
    pending,
    failure: failure ?? ("loadFailure" in state ? state.loadFailure : null),
    open,
    create,
    retryOpen,
    leave,
    installOwner,
    renameCurrent,
    setCurrentArchived,
    duplicateCurrent,
    deleteCurrent,
    copyRunId,
    copy,
    closeCopy: () => setCopyRunId(null),
    clearError: () => setFailure(null),
  };
}
