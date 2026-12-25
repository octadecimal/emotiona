import { createContext, useContext } from "react";
import { signal, useStudioSelector, useStudioValue } from "../model/draft";
import { jobIdPattern } from "./client";

export type LinkResult = "linked" | "refused" | "notFound";

/** What the server said about each run, or why the game can take none. */
export type LinkAnswer =
  ReadonlyMap<string, LinkResult> | "archived" | "deleted";

export type LinkRuns = (
  gameId: string,
  runs: readonly string[],
  signal: AbortSignal,
) => Promise<LinkAnswer>;

/**
 * Lists `id` as a run of the open draft while `work` submits it without a game.
 * A run derived from another is listed only while its `source` is.
 */
export type TrackRun = <T>(
  id: string,
  work: () => Promise<T>,
  source?: string,
) => Promise<T>;

export const untracked: TrackRun = (_id, work) => work();

/** The most runs one request links, which is every run an account retains. */
export const maxLinkedRuns = 64;
/** How long a submission that ended without a run can still arrive. */
const unknownOutcome = 30_000;
const firstRetry = 2_000;
const lastRetry = 60_000;
const failuresBeforeAlert = 3;

export function unlinkedRunsKey(owner: string, gameId: string) {
  return `emotiona:studio:unlinked-runs:${owner}:${gameId}`;
}

/** Run IDs still to link, and whether each one's submission has ended. */
type Runs = Map<string, boolean>;

function readStored(key: string): Runs {
  const runs: Runs = new Map();
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (stored && typeof stored === "object")
      for (const [id, settled] of Object.entries(stored))
        if (jobIdPattern.test(id)) runs.set(id, settled === true);
  } catch {
    // Without storage the list lasts as long as this page.
  }
  return runs;
}

/** Applies one tab's change, keeping runs another tab of the game added. */
function changeStored(key: string, change: (runs: Runs) => void) {
  const runs = readStored(key);
  change(runs);
  try {
    if (runs.size)
      localStorage.setItem(key, JSON.stringify(Object.fromEntries(runs)));
    else localStorage.removeItem(key);
  } catch {
    // This page still holds the list.
  }
}

interface Claim {
  readonly gameId: string;
  readonly key: string;
  readonly send: LinkRuns;
  readonly abort: AbortController;
  sending: boolean;
  /** A run was added or settled during the current attempt. */
  changed: boolean;
  stopped: boolean;
  failures: number;
  retry?: ReturnType<typeof setTimeout> | undefined;
}

/**
 * The runs an open draft made without a game, and the work of linking them once
 * the draft has one. The host keeps it with the draft, above the stages.
 */
export function createDraftRuns() {
  const runs: Runs = new Map();
  /** Runs the server linked, which history may not show yet. */
  const gained = new Set<string>();
  const changed = signal(0);
  const linked = signal(0);
  const stuck = signal(false);
  const deletedGame = signal<string | undefined>(undefined);
  let claim: Claim | undefined;
  /** The game that could take these runs is deleted, or another replaced it. */
  let closed = false;

  const publish = () => changed.set(changed.get() + 1);

  /** The runs lose their game, or stay with the one this draft left. */
  function close() {
    closed = true;
    runs.clear();
    gained.clear();
    publish();
  }

  /** A deleted game takes its runs with it, including the ones just linked. */
  function gameDeleted(gameId: string) {
    deletedGame.set(gameId);
    // The draft may have been saved as another game since.
    if (claim && claim.gameId !== gameId) return;
    if (claim) {
      claim.stopped = true;
      clearTimeout(claim.retry);
      changeStored(claim.key, (stored) => stored.clear());
    }
    stuck.set(false);
    close();
  }

  /** A claim that is over leaves storage alone: its game may be deleted. */
  function store(change: (runs: Runs) => void) {
    if (claim && !over(claim)) changeStored(claim.key, change);
  }

  function settle(id: string) {
    if (runs.get(id) !== false) return;
    runs.set(id, true);
    // Another tab can have linked the run or deleted the game since.
    store((stored) => {
      if (stored.has(id)) stored.set(id, true);
    });
    if (claim) void attempt(claim);
  }

  function settleLater(id: string) {
    setTimeout(() => settle(id), unknownOutcome);
  }

  const over = (current: Claim) =>
    current !== claim || current.abort.signal.aborted;

  async function attempt(current: Claim) {
    if (over(current) || current.stopped || current.retry !== undefined) return;
    if (current.sending) {
      current.changed = true;
      return;
    }
    if (!runs.size) return;
    current.sending = true;
    current.changed = false;
    // A run that settles while the server answers may have arrived just after.
    const sent = [...runs];
    let found = false;
    try {
      for (let start = 0; start < sent.length; start += maxLinkedRuns) {
        const batch = sent.slice(start, start + maxLinkedRuns);
        const answer = await current.send(
          current.gameId,
          batch.map(([id]) => id),
          current.abort.signal,
        );
        if (over(current) || current.stopped) return;
        if (typeof answer === "string") {
          current.stopped = true;
          stuck.set(false);
          if (answer === "deleted") gameDeleted(current.gameId);
          return;
        }
        const done = batch.flatMap(([id, settled]) => {
          const result = answer.get(id);
          if (result === "linked") {
            found = true;
            gained.add(id);
          }
          return result !== "notFound" || settled ? [id] : [];
        });
        for (const id of done) runs.delete(id);
        if (done.length) publish();
        changeStored(current.key, (stored) => {
          for (const id of done) stored.delete(id);
        });
      }
      current.failures = 0;
      stuck.set(false);
    } catch {
      if (over(current) || current.stopped) return;
      current.failures += 1;
      if (current.failures === failuresBeforeAlert) stuck.set(true);
      current.retry = setTimeout(
        () => {
          current.retry = undefined;
          void attempt(current);
        },
        Math.min(lastRetry, firstRetry * 2 ** (current.failures - 1)),
      );
    } finally {
      current.sending = false;
      if (found) linked.set(linked.get() + 1);
    }
    if (current.changed) void attempt(current);
  }

  const track: TrackRun = async (id, work, source) => {
    // An earlier sweep can still submit points after its game is gone.
    if (closed || (source !== undefined && !runs.has(source))) return work();
    runs.set(id, false);
    publish();
    store((stored) => stored.set(id, false));
    try {
      const result = await work();
      settle(id);
      return result;
    } catch (error) {
      // Even a refusal can follow an earlier try that got no answer.
      settleLater(id);
      throw error;
    }
  };

  return {
    track,
    /** Whether this draft made the run, unless the server refused to link it. */
    has: (id: string) => runs.has(id) || gained.has(id),
    /** Changes whenever `has` may answer differently. */
    changed,
    /** Changes whenever runs gain their game. */
    linked,
    gameDeleted,
    /** The last game of this draft that was found deleted. */
    deletedGame,
    /** Attempts keep failing and nobody has dismissed the alert. */
    stuck,
    dismiss: () => stuck.set(false),
    /** Links the listed runs to `gameId` until released, resuming earlier work. */
    claim(owner: string, gameId: string, send: LinkRuns): () => void {
      const key = unlinkedRunsKey(owner, gameId);
      // A game made from this draft's edits claims none of the first game's runs.
      if (claim && claim.key !== key) close();
      const current: Claim = {
        gameId,
        key,
        send,
        abort: new AbortController(),
        sending: false,
        changed: false,
        stopped: false,
        failures: 0,
      };
      claim = current;
      stuck.set(false);
      for (const [id, settled] of readStored(current.key)) {
        if (runs.has(id)) continue;
        runs.set(id, settled);
        if (!settled) settleLater(id);
      }
      publish();
      if (runs.size)
        changeStored(current.key, (stored) => {
          for (const [id, settled] of runs) stored.set(id, settled);
        });
      void attempt(current);
      return () => {
        current.abort.abort();
        clearTimeout(current.retry);
      };
    },
    /** Tries again after a save, in case an archived game was restored. */
    resume() {
      if (!claim?.stopped) return;
      claim.stopped = false;
      void attempt(claim);
    },
  };
}

export type DraftRuns = ReturnType<typeof createDraftRuns>;

const DraftRunsContext = createContext<DraftRuns | null>(null);
export const DraftRunsProvider = DraftRunsContext.Provider;

/** Absent in a tour, whose runs never belong to a game. */
export function useTrackRun(): TrackRun {
  return useContext(DraftRunsContext)?.track ?? untracked;
}

const neverLinked = signal(0);

/** Whether the open draft made this run. Renders again only when that changes. */
export function useOwnRun(id: string | undefined) {
  const runs = useContext(DraftRunsContext);
  return useStudioSelector(runs?.changed ?? neverLinked, () =>
    Boolean(id !== undefined && runs?.has(id)),
  );
}

const neverDeleted = signal<string | undefined>(undefined);

/** The open draft's game, once it is known to be deleted. */
export function useDeletedGame() {
  return useStudioValue(
    useContext(DraftRunsContext)?.deletedGame ?? neverDeleted,
  );
}

/** Lets go of a deleted game's runs. Does nothing in a tour. */
export function useGameDeleted() {
  return useContext(DraftRunsContext)?.gameDeleted;
}

/** A number that changes when the open draft's runs gain their game. */
export function useLinkedRuns() {
  return useStudioValue(useContext(DraftRunsContext)?.linked ?? neverLinked);
}
