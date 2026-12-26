// Ask Studio itself: the bar over the workspace, its expanded form and, on a
// phone, the sheet. Loaded when the chat is first opened.

import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, RefObject } from "react";
import { useStudioValue } from "../../model/draft";
import { useDismissable } from "../../stage-kit/dismissal";
import type { StudioDraft } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import type { ChatState } from "../contract";
import { WaitingLine } from "./cards";
import type { CardActions } from "./cards";
import { sourceNames } from "./copy";
import { setUntilTarget } from "./optimize";
import { InBar, InThread } from "./entries";
import {
  ChatIcon,
  CloseIcon,
  DownIcon,
  PlusIcon,
  SendIcon,
  UpIcon,
} from "./icons";
import { createChatSession } from "./session";
import type { ChatSession, Entry } from "./session";
import type { ChatSurface, FocusTarget } from "./surface";
import "./chat.css";

const placeholder = "Ask about or change this game";

export interface ChatDockProps {
  readonly surface: ChatSurface;
  readonly draft: StudioDraft<LinesDraft>;
  readonly phone: boolean;
  readonly sources: ChatState["sources"];
  readonly showAward?: CardActions["showAward"];
  readonly openOptimize?: CardActions["openOptimize"];
  readonly showPreview?: CardActions["showPreview"];
}

const chatParts = ".studio-chat-bar, .studio-chat-phone, .studio-chat-sheet";

/**
 * Opens the conversation for a card that waits. The controls that were focused
 * may go with the old form, so focus moves to the field if it was in the chat
 * or nowhere. Someone working elsewhere in Studio keeps it, and on a phone
 * keeps the workspace too: the sheet would take both.
 */
function openForCard(surface: ChatSurface, phone: boolean) {
  const focused = document.activeElement;
  const here =
    !focused ||
    focused === document.body ||
    focused.closest(chatParts) !== null;
  if (!here && phone) return;
  surface.expanded.set(true);
  if (here) surface.focusOn("input");
}

/** The draft's conversation, which lasts as long as the surface. */
function sessionFor(surface: ChatSurface, draft: StudioDraft<LinesDraft>) {
  if (surface.session?.draft === draft) return surface.session;
  surface.session?.dispose();
  const session = createChatSession(draft, () => surface.name);
  let seen = 0;
  // A card that waits for Apply opens the conversation, so it can be read.
  session.entries.subscribe(() => {
    const last = session.entries.get().at(-1);
    if (
      last?.kind === "proposal" &&
      last.status === "waiting" &&
      last.id > seen
    ) {
      seen = last.id;
      openForCard(
        surface,
        document.querySelector(".studio-shell.is-phone") !== null,
      );
    }
  });
  surface.session = session;
  return session;
}

/** Focuses the control when the surface asks for it. */
function useFocusRequest(
  surface: ChatSurface,
  target: FocusTarget,
  ref: RefObject<HTMLElement | null>,
) {
  const request = useStudioValue(surface.focus);
  useLayoutEffect(() => {
    if (request.to !== target || request.n === surface.focused) return;
    ref.current?.focus({ preventScroll: true });
    if (document.activeElement === ref.current) surface.focused = request.n;
  }, [ref, request, surface, target]);
}

interface InputProps {
  readonly surface: ChatSurface;
  readonly session: ChatSession;
}

function useMessage({ surface, session }: InputProps) {
  const text = useStudioValue(surface.text);
  const waiting = useStudioValue(session.busy) !== null;
  return {
    text,
    waiting,
    setText: (value: string) => surface.text.set(value),
    submit: (event?: FormEvent) => {
      event?.preventDefault();
      if (session.busy.get() || !text.trim()) return;
      surface.text.set("");
      void session.send(text);
    },
  };
}

function SendButton({ waiting }: { waiting: boolean }) {
  return (
    <button
      type="submit"
      className="button button-secondary button-icon studio-chat-send"
      aria-label="Send"
      aria-disabled={waiting || undefined}
    >
      <SendIcon />
    </button>
  );
}

function SourceBadge({ sources }: { sources: ChatState["sources"] }) {
  const [first] = sources;
  return first ? (
    <span className="studio-chat-src">
      <span className="ui-dot" aria-hidden="true" />
      <span>{sourceNames[first.source]}</span>
    </span>
  ) : null;
}

function InputRow({
  surface,
  session,
  phone,
  sources,
  expanded,
}: InputProps & {
  phone: boolean;
  sources: ChatState["sources"];
  expanded: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useFocusRequest(surface, "input", input);
  const { text, waiting, setText, submit } = useMessage({ surface, session });
  return (
    <form className="studio-chat-row" onSubmit={submit}>
      {phone ? (
        <button
          type="button"
          className="button button-icon"
          aria-label="Open the conversation"
          onClick={() => surface.expand()}
        >
          <UpIcon size={16} />
        </button>
      ) : (
        <span className="studio-chat-lead" aria-hidden="true">
          <ChatIcon size={16} />
        </span>
      )}
      <input
        ref={input}
        type="text"
        autoComplete="off"
        aria-label="Ask Studio"
        aria-keyshortcuts="/"
        maxLength={4000}
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <SendButton waiting={waiting} />
      {!phone && !expanded && <SourceBadge sources={sources} />}
      {phone ? (
        <button
          type="button"
          className="button button-icon"
          aria-label="Close Ask Studio"
          onClick={() => surface.close()}
        >
          <CloseIcon size={16} />
        </button>
      ) : (
        <button
          type="button"
          className="ui-key studio-chat-esc"
          aria-label="Close Ask Studio"
          onClick={() => surface.close()}
        >
          Esc
        </button>
      )}
    </form>
  );
}

/** The phone sheet's taller field: Enter sends, Shift and Enter adds a line. */
function Composer({ surface, session }: InputProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  useFocusRequest(surface, "input", input);
  const { text, waiting, setText, submit } = useMessage({ surface, session });
  function keyDown(event: KeyboardEvent) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    event.preventDefault();
    submit();
  }
  return (
    <form className="studio-chat-composer" onSubmit={submit}>
      <textarea
        ref={input}
        rows={1}
        aria-label="Message Studio"
        maxLength={4000}
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={keyDown}
      />
      <SendButton waiting={waiting} />
    </form>
  );
}

function Head({
  surface,
  session,
  sources,
  talked,
}: InputProps & { sources: ChatState["sources"]; talked: boolean }) {
  const collapse = useRef<HTMLButtonElement>(null);
  useFocusRequest(surface, "collapse", collapse);
  return (
    <div className="studio-chat-head">
      <span>Ask Studio</span>
      <SourceBadge sources={sources} />
      {talked && (
        <button
          type="button"
          className="button studio-chat-sm"
          onClick={() => {
            session.newChat();
            surface.focusOn("input");
          }}
        >
          <PlusIcon />
          New chat
        </button>
      )}
      <button
        ref={collapse}
        type="button"
        className="button studio-chat-sm"
        onClick={() => surface.collapse()}
      >
        <DownIcon />
        Collapse
      </button>
    </div>
  );
}

/** Keeps the newest reply in view. */
function useFollow(entries: readonly Entry[], waiting: boolean) {
  const log = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries.length, waiting]);
  return log;
}

function Thread({
  session,
  actions,
}: {
  session: ChatSession;
  actions: CardActions;
}) {
  const entries = useStudioValue(session.entries);
  const waiting = useStudioValue(session.busy) !== null;
  const log = useFollow(entries, waiting);
  return (
    <div
      ref={log}
      className="studio-chat-thread"
      role="log"
      aria-label="Conversation"
    >
      {entries.length === 0 && (
        <div className="studio-chat-empty">
          <span aria-hidden="true">
            <ChatIcon size={20} />
          </span>
          <h3>Ask Studio</h3>
          <p>
            Say what to change, or ask about the game. Exact values apply at
            once; anything Studio has to choose comes back as a proposal.
          </p>
        </div>
      )}
      {entries.map((entry) => (
        <InThread
          key={entry.id}
          entry={entry}
          session={session}
          actions={actions}
        />
      ))}
      <WaitingLine session={session} />
    </div>
  );
}

/** The last message and its answer, above the field. */
function Latest({
  surface,
  session,
  actions,
}: InputProps & { actions: CardActions }) {
  const entries = useStudioValue(session.entries);
  const waiting = useStudioValue(session.busy) !== null;
  const log = useFollow(entries, waiting);
  const start = entries.map(({ kind }) => kind).lastIndexOf("user");
  const asked = entries[start];
  if (asked?.kind !== "user") return null;
  const count = entries.filter(({ kind }) => kind === "user").length;
  return (
    <div
      ref={log}
      className="studio-chat-latest"
      role="log"
      aria-label="Latest reply"
    >
      <div className="studio-chat-line is-echo">
        <span className="studio-chat-echo">
          You: <b>{asked.text}</b>
        </span>
        <button
          type="button"
          className="button studio-chat-sm"
          onClick={() => surface.expand()}
        >
          <UpIcon />
          Conversation ({count})
        </button>
      </div>
      {entries.slice(start + 1).map((entry) => (
        <InBar
          key={entry.id}
          entry={entry}
          session={session}
          actions={actions}
        />
      ))}
      <WaitingLine session={session} />
    </div>
  );
}

export default function ChatDock({
  surface,
  draft,
  phone,
  sources,
  showAward,
  openOptimize,
  showPreview,
}: ChatDockProps) {
  const [session] = useState(() => sessionFor(surface, draft));
  const open = useStudioValue(surface.open);
  const expanded = useStudioValue(surface.expanded);
  const talked = useStudioValue(session.entries).length > 0;
  const pending = useStudioValue(draft.pending);
  // Escape in the bar steps back one form at a time.
  useEffect(() => {
    if (!open) surface.expanded.set(false);
  }, [open, surface]);
  // Back and Forward close the sheet, which covers the draft.
  const sheetShown = useDismissable(phone && open && expanded, () =>
    surface.expanded.set(false),
  );
  if (!open) return null;

  const actions: CardActions = {
    review: () => surface.expand(),
    // The bar comes back, so the change can be seen.
    settled: () => {
      if (surface.expanded.get()) surface.collapse();
      else surface.focusOn("input");
    },
    ...(openOptimize && {
      openOptimize,
      optimizeUntilTarget: () => {
        if (phone) surface.expanded.set(false);
        setUntilTarget(draft);
        openOptimize();
      },
    }),
    ...(showPreview && {
      showPreview: (place) => {
        // The sheet covers the stage, so it steps aside.
        if (phone) surface.expanded.set(false);
        showPreview(place);
      },
    }),
    ...(showAward && {
      showAward: (cell) => {
        // The sheet covers the paytable, so it steps aside.
        if (phone) surface.expanded.set(false);
        showAward(cell);
      },
    }),
  };
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (surface.expanded.get()) surface.collapse();
    else surface.close();
  }
  const head = (
    <Head
      surface={surface}
      session={session}
      sources={sources}
      talked={talked}
    />
  );
  const row = (
    <InputRow
      surface={surface}
      session={session}
      phone={phone}
      sources={sources}
      expanded={expanded}
    />
  );
  const latest = (
    <Latest surface={surface} session={session} actions={actions} />
  );

  // The desktop's two forms share one section and keep the field in place, so
  // focus and the caret stay through the change.
  if (!phone)
    return (
      <div className="studio-chat-anchor">
        <section
          className={`studio-chat-bar${expanded ? " is-expanded" : ""}`}
          aria-label="Ask Studio"
          onKeyDown={escape}
        >
          {expanded && head}
          {expanded ? <Thread session={session} actions={actions} /> : latest}
          {row}
        </section>
      </div>
    );
  if (!expanded)
    return (
      <div className="studio-chat-anchor">
        <section
          className="studio-chat-phone"
          data-pending={pending || undefined}
          aria-label="Ask Studio"
          onKeyDown={escape}
        >
          {latest}
          {row}
        </section>
      </div>
    );
  return (
    <Dialog.Root
      open={sheetShown}
      onOpenChange={(next) => {
        if (!next) surface.collapse();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="studio-preview-sheet-scrim studio-chat-scrim" />
        <Dialog.Content
          className="studio-preview studio-chat-sheet"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            surface.focusOn(surface.focus.get().to);
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <div className="studio-chat-grab" aria-hidden="true" />
          <Dialog.Title className="studio-preview-sr-only">
            Ask Studio
          </Dialog.Title>
          {head}
          <Thread session={session} actions={actions} />
          <Composer surface={surface} session={session} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
