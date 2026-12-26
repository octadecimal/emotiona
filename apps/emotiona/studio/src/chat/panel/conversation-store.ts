import { browserStorage } from "./browser-storage";
import { decodeEntry, encodeEntry } from "./conversation-codec";
import type { ConversationScope } from "./open-game";
import type { Entry } from "./session";

import {
  conversationDeleted,
  pruneConversations,
  readHistory,
  savedKey,
  tabKey,
  version,
} from "./conversation-storage";

// String storage is UTF-16. Keep ordinary histories within 128 KiB per game.
const maxLength = 64 * 1024;

export function awaitingAction(entry: Entry) {
  return (
    entry.kind === "saved-card" ||
    (entry.kind === "choice" && entry.picked === null) ||
    ((entry.kind === "proposal" || entry.kind === "new-game") &&
      entry.status === "waiting")
  );
}

export function loadConversation(
  scope: ConversationScope,
  now = Date.now(),
): { entries: readonly Entry[]; used: number; priorCost: number } | undefined {
  const { owner, draft, game } = scope;
  const tab = game === undefined;
  const key = tab ? tabKey(owner) : savedKey(owner, game);
  const data = readHistory(browserStorage(key, undefined, tab), now, tab);
  function takeTab() {
    if (game === undefined || conversationDeleted(owner, game))
      return undefined;
    const stored = loadConversation({ owner, draft, game: undefined }, now);
    if (
      stored &&
      saveConversation(scope, stored.entries, now, stored.priorCost)
    )
      clearTabConversation(owner, draft);
    return stored;
  }
  if (!data) return takeTab();
  if (tab && data.draft !== draft) return undefined;
  const ids = new Set<number>();
  const entries = data.entries.flatMap((value) => {
    const entry = decodeEntry(value);
    if (!entry || ids.has(entry.id)) return [];
    ids.add(entry.id);
    return [entry];
  });
  if (entries.length === 0) return takeTab();
  saveConversation(scope, entries, now, data.priorCost);
  return { entries, used: data.used, priorCost: data.priorCost };
}

/** Store one complete snapshot. Each tab's next write replaces the prior one. */
export function saveConversation(
  { owner, draft, game }: ConversationScope,
  entries: readonly Entry[],
  now = Date.now(),
  priorCost = 0,
) {
  if (game !== undefined && conversationDeleted(owner, game)) return false;
  const tab = game === undefined;
  const key = tab ? tabKey(owner) : savedKey(owner, game);
  const items = entries.flatMap((entry) => {
    const encoded = encodeEntry(entry);
    return encoded ? [{ text: JSON.stringify(encoded), entry }] : [];
  });
  let trimmedCost = priorCost;
  let length = 128 + items.reduce((sum, item) => sum + item.text.length + 1, 0);
  const keep = new Set(items);
  // Trim the oldest exchange together. Keep waiting cards even if the rest of
  // the exchange is trimmed, so they are still available to review or discard.
  let start = 0;
  for (let index = 1; index <= items.length && length > maxLength; index++) {
    if (index !== items.length && items[index]?.entry.kind !== "user") continue;
    for (const item of items.slice(start, index)) {
      if (awaitingAction(item.entry)) continue;
      keep.delete(item);
      length -= item.text.length + 1;
      trimmedCost += item.entry.cost ?? 0;
    }
    start = index;
  }
  const body = [...keep].map(({ text }) => text);
  const header = JSON.stringify({
    version,
    used: now,
    ...(tab && { draft }),
    priorCost: trimmedCost,
  }).slice(0, -1);
  const snapshot = `${header},"entries":[${body.join(",")}]}`;
  // If the waiting cards alone fill the budget, keep the previous snapshot
  // and the whole live conversation until a card is settled.
  if (snapshot.length > maxLength) return false;
  const saved = browserStorage(key, body.length ? snapshot : null, tab);
  if (!tab) pruneConversations(owner, now);
  return saved === snapshot;
}

export function clearTabConversation(owner: string, draft: string) {
  const key = tabKey(owner);
  if (
    readHistory(browserStorage(key, undefined, true), Date.now(), true)
      ?.draft === draft
  )
    browserStorage(key, null, true);
}
