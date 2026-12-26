import { menuKeyClassName } from "@slotbench/ui/menu";
import { buttonClassName, Button, IconButton } from "@slotbench/ui/button";
// Ask Studio itself: the bar over the workspace, its expanded form and, on a
// phone, the sheet. Loaded when the chat is first opened.

import * as Dialog from "@radix-ui/react-dialog";
import {
  Fragment,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { FormEvent, KeyboardEvent, RefObject } from "react";
import { signal, useStudioValue } from "../../model/draft";
import { requestedBudget } from "../../generation/requested-budget";
import { useDismissable } from "../../stage-kit/dismissal";
import type { StudioDraft } from "../../model/draft";
import type { LinesDraft } from "../../model/lines-draft";
import type { ChatState } from "../contract";
import { createChatAccount } from "./account";
import type { ChatAccount } from "./account";
import { WaitingLine } from "./cards";
import type { CardActions } from "./cards";
import { ConnectPanel, useNeedsConnection } from "./connect-panel";
import { conversationDate, useConversation } from "./use-conversation";
import { connectedNote, limitPlaceholder } from "./copy";
import { setUntilTarget } from "./optimize";
import { HomeEntry, InBar, InThread } from "./entries";
import { chatParts, focusIsHere, useFocusRequest } from "./focus";
import {
  ChatIcon,
  CloseIcon,
  DownIcon,
  PinIcon,
  PlusIcon,
  SendIcon,
  UpIcon,
} from "./icons";
import { ModelList } from "./model-list";
import { GameOpenerContext } from "./open-game";
import { createChatSession, handOverConversation } from "./session";
import type { Conversation, Entry } from "./session";
import { SourceBadge } from "./source-menu";
import { PIN_QUERY, useWindowMatches } from "./surface";
import type { ChatSurface } from "./surface";
import "./chat.css";
import "./openrouter.css";

const placeholder = "Ask about or change this game";
const homeExample =
  "a high volatility game with free spins, 8 symbols, 3 scatters trigger free spins, 96% RTP";
const noPending = signal(false);

export interface ChatDockProps {
  readonly surface: ChatSurface;
  readonly draft: StudioDraft<LinesDraft> | null;
  readonly phone: boolean;
  readonly sources: ChatState["sources"];
  readonly showAward?: CardActions["showAward"];
  readonly openOptimize?: CardActions["openOptimize"];
  readonly openGenerate?: () => void;
  readonly showPreview?: CardActions["showPreview"];
}

/**
 * Opens the conversation for a card that waits. The controls that were focused
 * may go with the old form, so focus moves to the field if it was in the chat
 * or nowhere. Someone working elsewhere in Studio keeps it, and on a phone
 * keeps the workspace too: the sheet would take both.
 */
function openForCard(surface: ChatSurface, phone: boolean) {
  const here = focusIsHere();
  if (!here && phone) return;
  surface.expanded.set(true);
  if (here) surface.focusOn("input");
}

/** The account's sources, which last as long as the surface. */
function accountFor(surface: ChatSurface, sources: ChatState["sources"]) {
  if (surface.account) return surface.account;
  const account = createChatAccount(sources);
  account.events.connected = () => {
    surface.session?.tell(
      connectedNote(account.isFree(), account.route().model !== null),
    );
    surface.expanded.set(true);
    if (surface.open.get() && focusIsHere()) surface.focusOn("input");
  };
  account.events.disconnected = () => surface.session?.disconnected();
  surface.account = account;
  return account;
}

/** The draft's conversation, which lasts as long as the surface. */
function sessionFor(
  surface: ChatSurface,
  draft: StudioDraft<LinesDraft> | null,
  account: ChatAccount,
) {
  if (surface.session?.draft === draft) return surface.session;
  if (surface.session) surface.disposeSession();
  const name = () => surface.name;
  const session = draft
    ? createChatSession(draft, name, account.route, account.answeredBy)
    : createChatSession(null, name, account.route, account.answeredBy);
  let seen = 0;
  // A card that waits for Apply opens the conversation, so it can be read.
  session.entries.subscribe(() => {
    const last = session.entries.get().at(-1);
    // The key went without Studio's doing, so the chat asks to connect.
    if (last?.kind === "info" && last.failure?.error === "not-connected")
      void account.refresh();
    if (
      (last?.kind === "proposal" || last?.kind === "new-game") &&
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

/** Carries the caret from one message field to the one that replaces it. */
function useKeptCaret(
  surface: ChatSurface,
  ref: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
) {
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    const { caret } = surface;
    if (caret) {
      field.setSelectionRange(caret.start, caret.end);
      if (caret.focused) field.focus({ preventScroll: true });
      surface.caret = undefined;
    }
    return () => {
      surface.caret = {
        start: field.selectionStart ?? field.value.length,
        end: field.selectionEnd ?? field.value.length,
        focused: document.activeElement === field,
      };
    };
  }, [ref, surface]);
}

interface InputProps {
  readonly surface: ChatSurface;
  readonly session: Conversation;
  readonly account: ChatAccount;
}

/** What the empty field says: that the free model is used up, or what to do. */
function usePlaceholder(
  { surface, session, account }: InputProps,
  phone = false,
) {
  const last = useStudioValue(session.entries).at(-1);
  useStudioValue(account.settings);
  useStudioValue(account.offer);
  useStudioValue(account.picked);
  const failure = last?.kind === "info" ? last.failure : undefined;
  return failure?.error === "daily-limit" &&
    account.source() === "openrouter" &&
    account.isFree()
    ? limitPlaceholder(failure.resetsAt)
    : surface.home
      ? phone
        ? "Describe a game to start it"
        : "Describe a game to start it: features, symbols, RTP, volatility"
      : placeholder;
}

function useMessage({ surface, session }: Omit<InputProps, "account">) {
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
    <IconButton
      type="submit"
      variant="secondary"
      className="studio-chat-send"
      label="Send"
      aria-disabled={waiting || undefined}
    >
      <SendIcon />
    </IconButton>
  );
}

function PinButton({ surface }: { surface: ChatSurface }) {
  const pinned = useStudioValue(surface.pinned);
  const fits = useWindowMatches(PIN_QUERY);
  const blocked = !pinned && !fits;
  const button = useRef<HTMLButtonElement>(null);
  // The column's head and the bar's row each have this button, so crossing
  // 1200px replaces it. A request for focus elsewhere comes first. The new
  // button mounts in the same render; any other unmount drops the focus.
  useLayoutEffect(() => {
    const element = button.current;
    if (surface.pinFocused) element?.focus({ preventScroll: true });
    surface.pinFocused = false;
    return () => {
      surface.pinFocused =
        document.activeElement === element &&
        surface.focus.get().n === surface.focused;
      queueMicrotask(() => {
        surface.pinFocused = false;
      });
    };
  }, [surface]);
  const label = pinned
    ? "Unpin: return to the bar"
    : fits
      ? "Pin beside the inspector"
      : "Pin beside the inspector (needs a window 1200px or wider)";
  return (
    <button
      ref={button}
      type="button"
      className={buttonClassName({
        icon: true,
        className: "studio-chat-sm studio-chat-pin",
      })}
      aria-pressed={pinned}
      aria-disabled={blocked || undefined}
      aria-label={label}
      title={label}
      onClick={() => {
        if (!blocked) surface.pin(!pinned);
      }}
    >
      <PinIcon />
    </button>
  );
}

function InputRow({
  surface,
  session,
  account,
  phone,
  expanded,
}: InputProps & {
  phone: boolean;
  expanded: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useKeptCaret(surface, input);
  useFocusRequest(surface, "input", input);
  const { text, waiting, setText, submit } = useMessage({ surface, session });
  const hint = usePlaceholder({ surface, session, account }, phone);
  return (
    <form className="studio-chat-row" onSubmit={submit}>
      {phone ? (
        <IconButton
          type="button"
          label="Open the conversation"
          onClick={() => surface.expand()}
        >
          <UpIcon size={16} />
        </IconButton>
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
        placeholder={hint}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <SendButton waiting={waiting} />
      {!phone && !expanded && (
        <SourceBadge account={account} session={session} />
      )}
      {!phone && !surface.home && <PinButton surface={surface} />}
      {phone ? (
        <IconButton
          type="button"
          label="Close Ask Studio"
          onClick={() => surface.close()}
        >
          <CloseIcon size={16} />
        </IconButton>
      ) : (
        <button
          type="button"
          className={menuKeyClassName("studio-chat-esc")}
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
function Composer({ surface, session, account }: InputProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  useKeptCaret(surface, input);
  useFocusRequest(surface, "input", input);
  const { text, waiting, setText, submit } = useMessage({ surface, session });
  const hint = usePlaceholder({ surface, session, account }, true);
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
        placeholder={hint}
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
  account,
  talked,
  connecting,
  column,
  note,
  clear,
}: InputProps & {
  talked: boolean;
  connecting: boolean;
  /** The head of the pinned column, which hides rather than collapses. */
  column: boolean;
  /** How the pin shows, on its own line. */
  note: string | undefined;
  clear: () => void;
}) {
  const collapse = useRef<HTMLButtonElement>(null);
  useFocusRequest(surface, "collapse", collapse);
  return (
    <>
      <div className={`studio-chat-head${note ? " has-note" : ""}`}>
        <span>Ask Studio</span>
        <SourceBadge account={account} session={session} />
        {talked && !connecting && !surface.home && (
          <Button
            type="button"
            className="studio-chat-sm studio-chat-new"
            title="New chat"
            onClick={() => {
              surface.text.set("");
              clear();
              surface.focusOn("input");
            }}
          >
            <PlusIcon />
            <span>New chat</span>
          </Button>
        )}
        {column ? (
          <>
            <PinButton surface={surface} />
            <IconButton
              type="button"
              className="studio-chat-sm"
              label="Hide Ask Studio (stays pinned)"
              onClick={() => surface.close()}
            >
              <CloseIcon />
            </IconButton>
          </>
        ) : connecting ? (
          <IconButton
            type="button"
            className="studio-chat-sm"
            label="Close Ask Studio"
            onClick={() => surface.close()}
          >
            <CloseIcon />
          </IconButton>
        ) : (
          <button
            ref={collapse}
            type="button"
            className={buttonClassName({ className: "studio-chat-sm" })}
            onClick={() => surface.collapse()}
          >
            <DownIcon />
            Collapse
          </button>
        )}
      </div>
      {note && <p className="studio-chat-pinnote">{note}</p>}
    </>
  );
}

/** Keeps the newest reply, or what follows it, in view. */
function useFollow(entries: readonly Entry[], waiting: boolean) {
  const log = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries.length, waiting]);
  return log;
}

/**
 * As useFollow, but keeps the reader's place while the conversation moves
 * between the column and the bar.
 */
function usePlace(
  surface: ChatSurface,
  entries: readonly Entry[],
  waiting: boolean,
) {
  const log = useRef<HTMLDivElement>(null);
  const seen = `${entries.length} ${waiting}`;
  useLayoutEffect(() => {
    const element = log.current;
    if (!element) return;
    if (surface.place?.seen !== seen) surface.place = { seen, top: null };
    const settle = () => {
      element.scrollTop = surface.place?.top ?? element.scrollHeight;
    };
    settle();
    const note = () => {
      const below =
        element.scrollHeight - element.scrollTop - element.clientHeight;
      surface.place = { seen, top: below < 2 ? null : element.scrollTop };
    };
    element.addEventListener("scroll", note);
    const resized =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(settle);
    resized?.observe(element);
    return () => {
      element.removeEventListener("scroll", note);
      resized?.disconnect();
    };
  }, [seen, surface]);
  return log;
}

function Thread({
  surface,
  session,
  account,
  actions,
  connecting,
  kept,
  cleared,
}: InputProps & {
  actions: CardActions;
  connecting: boolean;
  kept: ReturnType<typeof useConversation>["kept"];
  cleared: boolean;
}) {
  const entries = useStudioValue(session.entries);
  const waiting = useStudioValue(session.busy) !== null;
  const log = usePlace(surface, entries, waiting || connecting);
  const date = kept && conversationDate(kept.used);
  return (
    <div
      ref={log}
      className="studio-chat-thread"
      role="log"
      aria-label="Conversation"
    >
      {kept !== undefined && entries.length > 0 && (
        <p className="studio-chat-restored">
          Kept on this device for {surface.name}. {date}
        </p>
      )}
      {entries.length === 0 && !connecting && (
        <div className="studio-chat-empty">
          <span aria-hidden="true">
            <ChatIcon size={20} />
          </span>
          <h3>
            {surface.home
              ? "Start from a prompt"
              : cleared
                ? "New chat"
                : "Ask Studio"}
          </h3>
          <p>
            {surface.home
              ? "Describe the game you want: grid, features, symbols, RTP and volatility. Exact values are kept; Studio proposes the rest before anything is created."
              : cleared
                ? `The earlier conversation for ${surface.name} was cleared from this device. The game is unchanged.`
                : "Say what to change, or ask about the game. Exact values apply at once; anything Studio has to choose comes back as a proposal."}
          </p>
          {surface.home && (
            <Button
              type="button"
              className="studio-chat-chip"
              onClick={() => {
                surface.text.set(homeExample);
                surface.focusOn("input");
              }}
            >
              Use an example
            </Button>
          )}
          {cleared && !waiting && (
            <Button
              type="button"
              className="studio-chat-chip"
              onClick={() => {
                surface.focusOn("input");
                void session.send("why is my hit rate so low?");
              }}
            >
              why is my hit rate so low?
            </Button>
          )}
        </div>
      )}
      {entries.map((entry) => (
        <Fragment key={entry.id}>
          {session.draft ? (
            <InThread
              entry={entry}
              session={session}
              account={account}
              actions={actions}
            />
          ) : (
            <HomeEntry
              entry={entry}
              session={session}
              account={account}
              actions={actions}
            />
          )}
          {date !== "Today" && kept?.lastId === entry.id && (
            <div className="studio-chat-day">Today</div>
          )}
        </Fragment>
      ))}
      <WaitingLine session={session} />
      {connecting && <ConnectPanel account={account} surface={surface} />}
    </div>
  );
}

/** The last message and its answer, above the field. */
function Latest({
  surface,
  session,
  account,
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
        <Button
          type="button"
          className="studio-chat-sm"
          onClick={() => surface.expand()}
        >
          <UpIcon />
          Conversation ({count})
        </Button>
      </div>
      {entries
        .slice(start + 1)
        .map((entry) =>
          session.draft ? (
            <InBar
              key={entry.id}
              entry={entry}
              session={session}
              account={account}
              actions={actions}
            />
          ) : (
            <HomeEntry
              key={entry.id}
              entry={entry}
              session={session}
              account={account}
              actions={actions}
              compact
            />
          ),
        )}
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
  openGenerate,
  showPreview,
}: ChatDockProps) {
  const [account] = useState(() => accountFor(surface, sources));
  const [session] = useState(() => sessionFor(surface, draft, account));
  const conversation = useConversation(session, surface);
  const incoming = use(GameOpenerContext)?.initialChat;
  useLayoutEffect(() => {
    if (session.draft && incoming?.entries.get().length)
      handOverConversation(incoming, session);
  }, [incoming, session]);
  const open = useStudioValue(surface.open);
  const connecting = useNeedsConnection(account);
  const chosen = useStudioValue(account.choosing);
  const choosing = connecting ? null : chosen;
  // Both take the expanded form, and give the bar back when they are done.
  const expanded =
    useStudioValue(surface.expanded) || connecting || choosing !== null;
  const talked = useStudioValue(session.entries).length > 0;
  const pending = useStudioValue(draft?.pending ?? noPending);
  const pinned = useStudioValue(surface.pinned);
  const fits = useWindowMatches(PIN_QUERY);
  const column = !phone && pinned && fits;
  // A pinned chat is already whole when the column stops fitting. It is made
  // whole again here when the column returns after Collapse, or a phone turns
  // wider. A wider form that becomes a phone leaves the sheet only for a card.
  useLayoutEffect(() => {
    const before = surface.shape;
    const shape = column ? "column" : phone ? "phone" : "bar";
    surface.shape = shape;
    if (!surface.pinned.get() || !surface.open.get()) return;
    if (column || (before === "phone" && !phone)) surface.expanded.set(true);
    else if (phone && before && before !== "phone")
      surface.expanded.set(surface.hasCard());
  }, [column, phone, surface]);
  // Escape in the bar steps back one form at a time.
  useEffect(() => {
    if (open) return;
    surface.expanded.set(false);
    account.choosing.set(null);
  }, [account, open, surface]);
  // Back and Forward close the sheet, which covers the draft.
  const sheetShown = useDismissable(phone && open && expanded, () => {
    if (connecting) surface.close();
    account.choosing.set(null);
    surface.expanded.set(false);
  });
  if (!open) return null;

  const actions: CardActions = {
    review: () => surface.expand(),
    // The bar comes back, so the change can be seen.
    settled: () => {
      if (!column && surface.expanded.get()) surface.collapse();
      else surface.focusOn("input");
    },
    ...(draft &&
      openOptimize && {
        openOptimize,
        optimizeUntilTarget: () => {
          if (phone) surface.expanded.set(false);
          setUntilTarget(draft);
          openOptimize();
        },
      }),
    ...(draft &&
      openGenerate && {
        openGenerate: (rounds) => {
          if (phone) surface.expanded.set(false);
          requestedBudget(draft).set(rounds);
          openGenerate();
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
  /** One step back: from the list to the conversation, then to the bar. */
  function back() {
    if (choosing) {
      account.choosing.set(null);
      surface.focusOn("input");
    } else if (surface.expanded.get() && !connecting) surface.collapse();
    else surface.close();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    // The pinned chat stays, and the workspace takes focus back. Only the
    // model list is left first, as in the bar.
    if (column && !choosing) {
      const target = surface.outside?.isConnected
        ? surface.outside
        : document.querySelector<HTMLElement>(".studio-shell-shead h1");
      target?.focus({ preventScroll: true });
    } else back();
  }
  const head = (
    <Head
      surface={surface}
      session={session}
      account={account}
      talked={talked}
      connecting={connecting}
      column={column}
      note={
        surface.home
          ? "Starts a new game; nothing is created until you choose Create game"
          : column
            ? "Pinned · opens here until you unpin"
            : pinned && !phone
              ? "Pinned · shown here below 1200px"
              : undefined
      }
      clear={conversation.clear}
    />
  );
  const row = (
    <InputRow
      surface={surface}
      session={session}
      account={account}
      phone={phone}
      expanded={expanded}
    />
  );
  const latest = (
    <Latest
      surface={surface}
      session={session}
      account={account}
      actions={actions}
    />
  );
  const thread = choosing ? (
    <ModelList
      account={account}
      session={session}
      first={choosing}
      done={back}
    />
  ) : (
    <Thread
      surface={surface}
      session={session}
      account={account}
      actions={actions}
      connecting={connecting}
      kept={conversation.kept}
      cleared={conversation.cleared}
    />
  );
  // The panel to connect is as tall as it needs, unless it follows a
  // conversation.
  const form = `${expanded ? " is-expanded" : ""}${connecting && !talked ? " is-connect" : ""}`;

  // The desktop's forms share one section, so the field and the conversation
  // stay in place through the change.
  if (!phone)
    return (
      <div className={`studio-chat-anchor${column ? " is-column" : ""}`}>
        <section
          className={
            column
              ? "studio-chat-column"
              : `studio-chat-bar${form}${surface.home ? " is-home" : ""}`
          }
          role={column ? "complementary" : undefined}
          aria-label={column ? "Ask Studio, pinned" : "Ask Studio"}
          onKeyDown={escape}
          onFocus={({ relatedTarget }) => {
            if (
              relatedTarget instanceof HTMLElement &&
              !relatedTarget.closest(chatParts)
            )
              surface.outside = relatedTarget;
          }}
        >
          {(column || expanded) && !choosing && head}
          {column || expanded ? thread : latest}
          {!connecting &&
            !choosing &&
            (column ? (
              <Composer surface={surface} session={session} account={account} />
            ) : (
              row
            ))}
        </section>
      </div>
    );
  if (!expanded)
    return (
      <div className="studio-chat-anchor">
        <section
          className={`studio-chat-phone${surface.home ? " is-home" : ""}`}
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
        if (!next) back();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className={`studio-preview-sheet-scrim studio-chat-scrim${surface.home ? " is-home" : ""}`}
        />
        <Dialog.Content
          className={`studio-preview studio-chat-sheet${form}${surface.home ? " is-home" : ""}`}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            surface.focusOn(surface.focus.get().to);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // The sheet kept the focus until now. The bar takes its own.
            if (!surface.open.get()) surface.button.current?.focus();
          }}
        >
          <div className="studio-chat-grab" aria-hidden="true" />
          <Dialog.Title className="studio-preview-sr-only">
            Ask Studio
          </Dialog.Title>
          {!choosing && head}
          {thread}
          {!connecting && !choosing && (
            <Composer surface={surface} session={session} account={account} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
