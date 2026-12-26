import { useLayoutEffect } from "react";
import { useStudioValue } from "../../model/draft";
import type { ConversationScope } from "./open-game";
import {
  clearTabConversation,
  loadConversation,
  saveConversation,
} from "./conversation-store";
import type { ChatSession, Conversation } from "./session";
import type { ChatSurface } from "./surface";

/** Bind once for the session, even if the dock unmounts during a reply. */
export function bindConversation(session: ChatSession, surface: ChatSurface) {
  let prior: ConversationScope | null = null;
  function sync() {
    const scope = surface.conversationScope.get();
    if (!scope) return;
    const before = prior;
    prior = scope;
    if (!before && session.entries.get().length === 0) {
      const stored = loadConversation(scope);
      if (!stored) return;
      session.acceptConversation(stored.entries, stored.priorCost, false);
      const last = stored.entries.at(-1);
      if (last) surface.kept.set({ used: stored.used, lastId: last.id });
      surface.expanded.set(true);
      for (const entry of stored.entries) {
        if (entry.kind === "saved-card") void session.rebuild(entry.id, true);
      }
    } else if (before && before.game !== scope.game) {
      const saved = saveConversation(
        scope,
        session.entries.get(),
        Date.now(),
        session.spentBefore(),
      );
      if (saved && before.game === undefined)
        clearTabConversation(before.owner, before.draft);
    }
  }
  sync();
  const stopScope = surface.conversationScope.subscribe(sync);
  const stopChanges = session.changes.subscribe(() => {
    const entries = session.entries.get();
    if (entries.length) surface.cleared.set(false);
    if (prior)
      saveConversation(prior, entries, Date.now(), session.spentBefore());
  });
  return () => {
    stopChanges();
    stopScope();
  };
}

export function useConversation(session: Conversation, surface: ChatSurface) {
  useLayoutEffect(() => {
    if (session.draft)
      surface.stopStoring ??= bindConversation(session, surface);
  }, [session, surface]);
  return {
    kept: useStudioValue(surface.kept),
    cleared: useStudioValue(surface.cleared),
    clear: () => {
      session.newChat();
      surface.kept.set(undefined);
      surface.cleared.set(true);
    },
  };
}

export function conversationDate(time: number) {
  const day = new Date(time).toDateString();
  const yesterday = new Date();
  if (day === yesterday.toDateString()) return "Today";
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    time,
  );
}
