import { signal } from "../../model/draft";
import { GamesError } from "../../games/client";
import type { OwnedEntry } from "../../games/client";
import type { createRevisionClient } from "../../games/revision-client";
import { unlinkedRunsKey } from "../../runs/draft-runs";

export type Client = ReturnType<typeof createRevisionClient>;
export type PreviewOpen = (
  saved: Awaited<ReturnType<Client["load"]>>,
  turn: AbortSignal,
) => void;

const savedDates = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const shortSavedDates = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

export function formatTimestamp(seconds: number | null, compact = false) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0)
    return null;
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return {
    iso: date.toISOString(),
    label: compact ? shortSavedDates.format(date) : savedDates.format(date),
  };
}

export function message(error: unknown) {
  if (error instanceof GamesError && error.code === "game_revision_conflict")
    return "A newer draft was saved elsewhere. Your edits are still in this tab.";
  return error instanceof Error
    ? error.message
    : "Studio could not finish the request.";
}

export function revisionPreference(owner: string, game: string) {
  return `emotiona:studio:revision:${owner}:${game}`;
}

export function clearSavedDraftStorage(owner: string, gameId: string) {
  void import("../../chat/panel/conversation-storage").then(
    ({ deleteConversation }) => deleteConversation(owner, gameId),
  );
  const previewKey = `emotiona:studio-preview:${owner}`;
  try {
    localStorage.removeItem(revisionPreference(owner, gameId));
    localStorage.removeItem(`${previewKey}:stage:${gameId}`);
    localStorage.removeItem(`${previewKey}:selection:${gameId}`);
    localStorage.removeItem(unlinkedRunsKey(owner, gameId));
  } catch {
    /* Ignore blocked browser storage. */
  }
  try {
    sessionStorage.removeItem(`${previewKey}:stage:${gameId}`);
  } catch {
    /* Ignore blocked browser storage. */
  }
}

export function dedupeOwnedGames(
  existing: readonly OwnedEntry[],
  incoming: readonly OwnedEntry[],
): OwnedEntry[] {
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

export function remembered(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function remember(key: string, id: string) {
  try {
    localStorage.setItem(key, id);
  } catch {
    /* The current tab can still select revisions. */
  }
}

/** Removes a share link's parameters from the address bar. */
export function clearSharedLink() {
  const url = new URL(window.location.href);
  url.searchParams.delete("studio-share");
  url.searchParams.delete("revision");
  window.history.replaceState(window.history.state, "", url);
}

export function sharedLink(game: string, revision: string) {
  const url = new URL("/", window.location.origin);
  url.searchParams.set("studio-share", game);
  url.searchParams.set("revision", revision);
  return url.href;
}

// A rename outlasts the menu or list that sent it, so it is tracked out here.
export const renaming = signal<ReadonlySet<string>>(new Set());

export async function trackRename<T>(
  gameId: string,
  send: () => Promise<T>,
): Promise<T> {
  const list = (ids: string[]) => renaming.set(new Set(ids));
  list([...renaming.get(), gameId]);
  try {
    return await send();
  } finally {
    list([...renaming.get()].filter((id) => id !== gameId));
  }
}
