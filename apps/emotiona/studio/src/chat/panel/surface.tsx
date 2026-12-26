import { menuKeyClassName } from "@slotbench/ui/menu";
import { buttonClassName } from "@slotbench/ui/button";
// What the shell needs of the chat before its panel loads: whether the account
// is offered it, whether it is open, and the button that opens it.

import { useEffect, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import { signal, useStudioValue } from "../../model/draft";
import type { ChatState } from "../contract";
import type { ChatAccount } from "./account";
import type { ConversationScope } from "./open-game";
import { ChatIcon } from "./icons";
import type { Conversation } from "./session";
import "./ask-button.css";

export type FocusTarget = "input" | "collapse";

const PINNED_KEY = "emotiona:studio-chat-pinned";

/** Kept here too, so a pin outlasts the game while storage is blocked. */
let chosenPin: boolean | undefined;

function readPinned(): boolean {
  if (chosenPin !== undefined) return chosenPin;
  try {
    return localStorage.getItem(PINNED_KEY) === "1";
  } catch {
    return false;
  }
}

function writePinned(pinned: boolean) {
  chosenPin = pinned;
  try {
    localStorage.setItem(PINNED_KEY, pinned ? "1" : "0");
  } catch {
    // Blocked browser storage keeps the pin until the page closes.
  }
}

/** The narrowest window with room for the chat beside the inspector. */
export const PIN_QUERY = "(min-width: 1200px)";

const matches = (query: string) =>
  typeof window.matchMedia === "function" && window.matchMedia(query).matches;

/** Whether the window matches, followed as it resizes. */
export function useWindowMatches(query: string): boolean {
  return useSyncExternalStore(
    (change) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const media = window.matchMedia(query);
      media.addEventListener("change", change);
      return () => media.removeEventListener("change", change);
    },
    () => matches(query),
  );
}

export function createChatSurface(home = false) {
  const open = signal(false);
  const expanded = signal(false);
  /** Counts requests, so the same target can be focused again. */
  const focus = signal<{ readonly to: FocusTarget; readonly n: number }>({
    to: "input",
    n: 0,
  });
  const pinned = signal(!home && readPinned());
  return {
    home,
    open,
    expanded,
    focus,
    /** Whether this device keeps the chat beside the inspector. */
    pinned,
    /** The form the dock last showed, kept while it is unmounted. */
    shape: undefined as "column" | "bar" | "phone" | undefined,
    /** The caret, kept while one message field replaces another. */
    caret: undefined as
      { start: number; end: number; focused: boolean } | undefined,
    /** Where the conversation is scrolled to; `top` is null at its end. */
    place: undefined as { seen: string; top: number | null } | undefined,
    /** What had focus before the pinned chat did. */
    outside: undefined as HTMLElement | undefined,
    /** Whether the pin button had focus as its form went away. */
    pinFocused: false,
    /** The last focus request a control has answered. */
    focused: 0,
    /** What is typed, kept while the bar changes shape. */
    text: signal(""),
    button: { current: null } as RefObject<HTMLButtonElement | null>,
    name: "",
    session: undefined as Conversation | undefined,
    conversationScope: signal<ConversationScope | null>(null),
    kept: signal<{ used: number; lastId: number } | undefined>(undefined),
    cleared: signal(false),
    stopStoring: undefined as (() => void) | undefined,
    /** The account's sources, which outlive the panel. */
    account: undefined as ChatAccount | undefined,
    focusOn(to: FocusTarget) {
      focus.set({ to, n: focus.get().n + 1 });
    },
    hasCard() {
      return Boolean(
        this.session?.entries
          .get()
          .some((entry) => "status" in entry && entry.status === "waiting"),
      );
    },
    show(phone: boolean) {
      // A pinned chat is the whole conversation, as the column or in the bar.
      // Phones have no pin, so theirs opens as it does unpinned.
      if ((!phone && pinned.get()) || this.hasCard()) expanded.set(true);
      this.caret = undefined;
      open.set(true);
      this.focusOn("input");
    },
    expand() {
      expanded.set(true);
      this.focusOn("collapse");
    },
    collapse() {
      this.place = undefined;
      expanded.set(false);
      this.focusOn("input");
    },
    /** Opens a pinned chat with its game, without taking focus. */
    restore(phone: boolean) {
      if (phone || !pinned.get()) return;
      expanded.set(true);
      open.set(true);
    },
    pin(next: boolean) {
      writePinned(next);
      // Unpinning returns to the bar, expanded only for a card that waits.
      expanded.set(next || this.hasCard());
      pinned.set(next);
      open.set(true);
      this.focusOn("input");
    },
    close() {
      this.place = undefined;
      open.set(false);
      expanded.set(false);
      this.button.current?.focus();
    },
    disposeSession() {
      this.stopStoring?.();
      this.stopStoring = undefined;
      this.session?.dispose();
      this.session = undefined;
    },
    dispose() {
      this.disposeSession();
      this.account?.dispose();
    },
  };
}

export type ChatSurface = ReturnType<typeof createChatSurface>;

/** The account's sources, or null while the chat isn't offered to it. */
export function useChatSources(enabled: boolean) {
  const [sources, setSources] = useState<ChatState["sources"] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    void (async () => {
      const response = await fetch("/api/studio/chat", {
        signal: abort.signal,
      });
      if (!response.ok) return;
      const value: unknown = await response.json();
      if (
        abort.signal.aborted ||
        typeof value !== "object" ||
        value === null ||
        !("offered" in value) ||
        value.offered !== true
      )
        return;
      const { readState } = await import("../validate");
      const state = readState(value);
      if (!abort.signal.aborted && state?.offered) setSources(state.sources);
    })().catch(() => {});
    return () => abort.abort();
  }, [enabled]);
  return enabled ? sources : null;
}

export function AskStudioButton({
  surface,
  phone,
}: {
  surface: ChatSurface;
  phone: boolean;
}) {
  const open = useStudioValue(surface.open);
  return (
    <button
      ref={surface.button}
      type="button"
      className={
        phone
          ? buttonClassName({ icon: true, className: "studio-shell-ptop-btn" })
          : "studio-ask"
      }
      aria-label="Ask Studio"
      aria-keyshortcuts="/"
      title="Ask Studio (/)"
      {...(phone ? { "aria-expanded": open } : { "aria-pressed": open })}
      onClick={() => (open ? surface.close() : surface.show(phone))}
    >
      <ChatIcon size={phone ? 20 : 14} />
      {!phone && (
        <>
          <span>Ask Studio</span>
          <kbd className={menuKeyClassName()}>/</kbd>
        </>
      )}
    </button>
  );
}
