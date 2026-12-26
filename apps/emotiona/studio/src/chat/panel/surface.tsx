// What the shell needs of the chat before its panel loads: whether the account
// is offered it, whether it is open, and the button that opens it.

import { useEffect, useState } from "react";
import type { RefObject } from "react";
import { signal, useStudioValue } from "../../model/draft";
import type { ChatState } from "../contract";
import type { ChatAccount } from "./account";
import { ChatIcon } from "./icons";
import type { ChatSession } from "./session";
import "./ask-button.css";

export type FocusTarget = "input" | "collapse";

export function createChatSurface() {
  const open = signal(false);
  const expanded = signal(false);
  /** Counts requests, so the same target can be focused again. */
  const focus = signal<{ readonly to: FocusTarget; readonly n: number }>({
    to: "input",
    n: 0,
  });
  return {
    open,
    expanded,
    focus,
    /** The last focus request a control has answered. */
    focused: 0,
    /** What is typed, kept while the bar changes shape. */
    text: signal(""),
    button: { current: null } as RefObject<HTMLButtonElement | null>,
    name: "",
    session: undefined as ChatSession | undefined,
    /** The account's sources, which outlive the panel. */
    account: undefined as ChatAccount | undefined,
    focusOn(to: FocusTarget) {
      focus.set({ to, n: focus.get().n + 1 });
    },
    show() {
      const waiting = this.session?.entries
        .get()
        .some(
          (entry) => entry.kind === "proposal" && entry.status === "waiting",
        );
      if (waiting) expanded.set(true);
      open.set(true);
      this.focusOn("input");
    },
    expand() {
      expanded.set(true);
      this.focusOn("collapse");
    },
    collapse() {
      expanded.set(false);
      this.focusOn("input");
    },
    close() {
      open.set(false);
      expanded.set(false);
      this.button.current?.focus();
    },
    dispose() {
      this.session?.dispose();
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
    // Loaded apart, so the contract's schemas stay out of Studio's first load.
    void import("./client")
      .then(({ fetchChatState }) => fetchChatState(abort.signal))
      .then((state) => {
        if (!abort.signal.aborted && state?.offered) setSources(state.sources);
      })
      .catch(() => {});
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
        phone ? "button button-icon studio-shell-ptop-btn" : "studio-ask"
      }
      aria-label="Ask Studio"
      aria-keyshortcuts="/"
      title="Ask Studio (/)"
      {...(phone ? { "aria-expanded": open } : { "aria-pressed": open })}
      onClick={() => (open ? surface.close() : surface.show())}
    >
      <ChatIcon size={phone ? 20 : 14} />
      {!phone && (
        <>
          <span>Ask Studio</span>
          <kbd className="ui-key">/</kbd>
        </>
      )}
    </button>
  );
}
