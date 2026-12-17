import { digestPattern, isCount, jobIdPattern } from "./client";

export type GenerationStorageMode = "persistent" | "memory";

export type LiveGeneration = {
  id: string;
  seconds: number;
  inputDigest?: string;
};

const memoryLive = new Map<string, LiveGeneration | null>();
const memoryDeadlines = new Map<string, Map<string, number>>();

export function clearMemoryGenerationState(owner?: string) {
  if (owner === undefined) {
    memoryLive.clear();
    memoryDeadlines.clear();
    return;
  }
  memoryLive.delete(owner);
  memoryDeadlines.delete(owner);
}

function liveKey(owner: string) {
  return `emotiona:generation-live:${owner}`;
}

export function readLiveGeneration(
  owner: string,
  storage: GenerationStorageMode = "persistent",
): LiveGeneration | null {
  if (storage === "memory") return memoryLive.get(owner) ?? null;
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(liveKey(owner)) ?? "null",
    );
    if (
      !stored ||
      typeof stored !== "object" ||
      !("id" in stored) ||
      typeof stored.id !== "string" ||
      !jobIdPattern.test(stored.id) ||
      !("seconds" in stored) ||
      !isCount(stored.seconds, 900) ||
      stored.seconds === 0
    )
      return null;
    const inputDigest =
      "inputDigest" in stored &&
      typeof stored.inputDigest === "string" &&
      digestPattern.test(stored.inputDigest)
        ? stored.inputDigest
        : undefined;
    return {
      id: stored.id,
      seconds: stored.seconds,
      ...(inputDigest ? { inputDigest } : {}),
    };
  } catch {
    return null;
  }
}

export function writeLiveGeneration(
  owner: string,
  run: LiveGeneration | null,
  storage: GenerationStorageMode = "persistent",
) {
  if (storage === "memory") {
    if (run) memoryLive.set(owner, run);
    else memoryLive.delete(owner);
    return;
  }
  try {
    if (run) sessionStorage.setItem(liveKey(owner), JSON.stringify(run));
    else sessionStorage.removeItem(liveKey(owner));
  } catch {
    // The current page can still observe the job.
  }
}

function deadlineKey(owner: string) {
  return `emotiona:generation-deadlines:${owner}`;
}

function storedDeadlines(owner: string) {
  const data: unknown = JSON.parse(
    localStorage.getItem(deadlineKey(owner)) ?? "{}",
  );
  return data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {};
}

export function generationDeadline(
  owner: string,
  id: string,
  storage: GenerationStorageMode = "persistent",
) {
  if (storage === "memory") {
    const deadline = memoryDeadlines.get(owner)?.get(id);
    return isCount(deadline) ? deadline : null;
  }
  try {
    const deadline = storedDeadlines(owner)[id];
    return isCount(deadline) ? deadline : null;
  } catch {
    return null;
  }
}

export function renewGenerationDeadline(
  owner: string,
  { id, seconds }: LiveGeneration,
  storage: GenerationStorageMode = "persistent",
) {
  if (storage === "memory") {
    let entries = memoryDeadlines.get(owner);
    if (!entries) {
      entries = new Map();
      memoryDeadlines.set(owner, entries);
    }
    entries.set(id, Date.now() + seconds * 1000);
    return;
  }
  try {
    const deadlines = Object.entries(storedDeadlines(owner))
      .filter(
        ([job, deadline]) =>
          job !== id && jobIdPattern.test(job) && isCount(deadline),
      )
      .slice(-63);
    deadlines.push([id, Date.now() + seconds * 1000]);
    localStorage.setItem(
      deadlineKey(owner),
      JSON.stringify(Object.fromEntries(deadlines)),
    );
  } catch {
    // Without a shared deadline two tabs must not apply independent timers.
  }
}

export function withGenerationControl<T>(
  owner: string,
  id: string,
  signal: AbortSignal,
  action: () => Promise<T>,
) {
  return navigator.locks
    ? navigator.locks.request(`${deadlineKey(owner)}:${id}`, { signal }, action)
    : action();
}

export type DiscoveryClock = {
  elapsed: number;
  observedAt: number | null;
  segment: number;
};

export function observeDiscovery(
  clock: DiscoveryClock,
  running: boolean,
  now: number,
): DiscoveryClock {
  if (!running) {
    return clock.observedAt === null
      ? clock
      : {
          elapsed: clock.elapsed,
          observedAt: null,
          segment: clock.segment + 1,
        };
  }

  return {
    elapsed:
      clock.elapsed + (clock.observedAt === null ? 0 : now - clock.observedAt),
    observedAt: now,
    segment: clock.segment,
  };
}
