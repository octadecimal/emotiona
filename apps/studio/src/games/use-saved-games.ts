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
import type { RecentGame } from "./game-views";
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

function unavailable(error: unknown) {
  return error instanceof GamesError && error.code === "game_not_found";
}

export function useSavedGames(
  username: string | undefined,
  enabled: boolean,
  welcome: boolean,
  onOpened: (gameId: string) => void,
  onLostAccess: (gameId: string) => void,
  registerRecovery: ((access: RecoveryAccess | null) => void) | undefined,
) {
  const [client] = useState(() =>
    createGamesClient((path, init) => fetch(path, init)),
  );
  const [controller] = useState(
    () => new SaveController(client, { initialSpec }),
  );
  const [entry, setEntry] = useState<Entry | null>(null);
  const [recents, setRecents] = useState<readonly RecentGame[]>([]);
  const [recentError, setRecentError] = useState("");
  const [recentAttempt, setRecentAttempt] = useState(0);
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

  useEffect(() => {
    if (!enabled || !username || !welcome) return;
    const accountName = username;
    let abort: AbortController;
    function refresh() {
      abort?.abort();
      abort = new AbortController();
      const { signal } = abort;
      async function load() {
        try {
          const context = await client.connect(accountName, signal);
          const games = await client.recent(context, signal);
          if (signal.aborted) return;
          setRecents(games);
          setRecentError("");
          const rows = await Promise.all(
            games.map(async (row): Promise<RecentGame | null> => {
              try {
                const game = await client.detail(
                  context,
                  row.gameId,
                  "detail",
                  signal,
                );
                const revision =
                  game.access === "owner"
                    ? game.contentRevision
                    : game.publicRevision;
                const page = await client.runs(
                  context,
                  game.gameId,
                  revision,
                  undefined,
                  signal,
                );
                const selected = page.runs.find(
                  ({ runId }) =>
                    runId ===
                    (game.access === "owner"
                      ? game.working.selectedRunId
                      : game.readerRunId),
                );
                const length = page.runs.length;
                const edited =
                  selected?.availability === "available" &&
                  selected.summary.swapCount > 0;
                const count = `${length}${page.nextOrdinal ? "+" : ""} ${length === 1 ? "run" : "runs"}`;
                return {
                  ...row,
                  detail:
                    game.access === "public"
                      ? count
                      : !length
                        ? "Draft only"
                        : game.working.view === "targets"
                          ? `${count} · Targets draft`
                          : edited
                            ? `${count} · Run ${selected.ordinal} edited`
                            : count,
                };
              } catch (error) {
                return unavailable(error) ? null : row;
              }
            }),
          );
          if (!signal.aborted) setRecents(rows.filter((row) => row !== null));
        } catch (error) {
          if (signal.aborted) return;
          if (isSessionFailure(error)) reportUnauthenticated();
          else setRecentError(errorText(error));
        }
      }
      void load();
    }
    refresh();
    window.addEventListener("focus", refresh);
    function visible() {
      if (document.visibilityState === "visible") refresh();
    }
    document.addEventListener("visibilitychange", visible);
    return () => {
      abort.abort();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [client, enabled, username, welcome, recentAttempt]);

  const reader = entry?.kind === "reader" ? entry : null;
  function loseReaderAccess(gameId: string) {
    readerAbort.current?.abort();
    setCopyRunId(null);
    setEntry((current) => (current?.game.id === gameId ? null : current));
    setRecents((current) => current.filter((row) => row.gameId !== gameId));
    setFailure("This game is no longer available.");
    onLostAccess(gameId);
  }

  const readerFailed = useEffectEvent((error: unknown, id: string) => {
    if (unavailable(error)) {
      readerAbort.current?.abort();
      setCopyRunId(null);
      setEntry(null);
      setRecents((current) => current.filter((row) => row.gameId !== id));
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
      view: initial.selection.view,
      selectedRunId: initial.selection.selectedRunId,
      activeModel: initial.selection.activeModel,
      draft: initial.draft,
      fixedDraftWritable: current.draftStatus === "ready",
      symbolDraft: initial.symbolDraft,
      symbolDraftWritable: current.symbolDraftStatus === "ready",
      symbolsSupported: current.symbolsSupported,
      readRuns: (signal) => controller.readRuns(signal),
      readRun: async (id, signal) => {
        await controller.flush();
        return signal.aborted ? null : controller.readRun(id, signal);
      },
      select: (selection) => !current.editable || controller.select(selection),
      updateDraft: (draft) => controller.updateDraft(draft),
      updateSymbolDraft: (draft) => controller.updateSymbolDraft(draft),
      appendRun: (input) => controller.appendRun(input),
      replaceSwaps: (input) => controller.replaceSwaps(input),
      flush: () => {
        void controller.flush();
      },
    };
  }

  const workspace =
    entry?.kind === "owner"
      ? createOwnerWorkspace(entry.initial)
      : reader
        ? createReaderWorkspace(reader)
        : undefined;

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
    entry,
    workspace,
    state,
    reader,
    recents,
    recentError,
    retryRecents: () => setRecentAttempt((value) => value + 1),
    pending,
    failure: failure ?? ("loadFailure" in state ? state.loadFailure : null),
    open,
    create,
    retryOpen,
    leave,
    installOwner,
    copyRunId,
    copy,
    closeCopy: () => setCopyRunId(null),
    clearError: () => setFailure(null),
  };
}
