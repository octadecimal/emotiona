import { browserStorage } from "./browser-storage";

const month = 30 * 24 * 60 * 60 * 1000;
const maxGames = 20;
export const version = 1;
const deletedPrefix = "emotiona:chat-deleted:";
const prefix = (owner: string) =>
  `emotiona:chat-history:${encodeURIComponent(owner)}:`;
export const savedKey = (owner: string, game: string) =>
  prefix(owner) + encodeURIComponent(game);
export const tabKey = (owner: string) => prefix(owner) + "draft";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readHistory(raw: string | null, now: number, tab = false) {
  if (raw === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!object(parsed)) return undefined;
    const data = parsed;
    if (
      data.version !== version ||
      typeof data.used !== "number" ||
      !Number.isSafeInteger(data.used) ||
      (!tab && data.used <= now - month) ||
      data.used > now ||
      !Array.isArray(data.entries)
    )
      return undefined;
    const priorCost =
      typeof data.priorCost === "number" &&
      Number.isFinite(data.priorCost) &&
      data.priorCost >= 0
        ? data.priorCost
        : 0;
    const entries: unknown[] = data.entries;
    return { used: data.used, draft: data.draft, entries, priorCost };
  } catch {
    return undefined;
  }
}

export function pruneConversations(owner: string, now = Date.now()) {
  const start = prefix(owner);
  const saved: { key: string; used: number }[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(deletedPrefix)) {
        const deleted = Number(browserStorage(key));
        if (!Number.isFinite(deleted) || deleted <= now - month)
          browserStorage(key, null);
      }
      if (!key.startsWith(start)) continue;
      const row = readHistory(browserStorage(key), now);
      if (row) saved.push({ key, used: row.used });
      else browserStorage(key, null);
    }
  } catch {
    return; // Local history is optional.
  }
  saved.sort((left, right) => right.used - left.used);
  for (const { key } of saved.slice(maxGames)) browserStorage(key, null);
}

function deletionKey(owner: string, game: string) {
  return deletedPrefix + savedKey(owner, game);
}

export function conversationDeleted(owner: string, game: string) {
  return browserStorage(deletionKey(owner, game)) !== null;
}

export function deleteConversation(owner: string, game: string) {
  // An open tab may still have a reply in flight. Keep only a deletion date
  // so its next write cannot recreate the removed conversation.
  browserStorage(deletionKey(owner, game), String(Date.now()));
  browserStorage(savedKey(owner, game), null);
}
