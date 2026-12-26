import { dotClassName } from "@slotbench/ui/chip";
import {
  menuItemClassName,
  menuDividerClassName,
  menuClassName,
} from "@slotbench/ui/menu";
import { toggleClassName } from "@slotbench/ui/toggle";
// The source badge and its menu: which source answers, which kind of model, who
// may keep the messages, and Disconnect.

import * as Popover from "@radix-ui/react-popover";
import { useState } from "react";
import type { ReactNode } from "react";
import { useStudioValue } from "../../model/draft";
import { useDismissable } from "../../stage-kit/dismissal";
import type { ChatState } from "../contract";
import type { ChatAccount } from "./account";
import * as copy from "./copy";
import { moveFocus } from "./focus";
import { CheckIcon } from "./icons";
import { dollars } from "./price";
import type { Conversation } from "./session";

type Source = ChatState["sources"][number];

const openRouter = "OpenRouter · ";

function label(account: ChatAccount): string {
  const source = account.source();
  if (source === null) return "";
  if (source !== "openrouter" || !account.isConnected())
    return copy.sourceNames[source];
  const free = account.isFree();
  if (free === undefined) return copy.sourceNames.openrouter;
  return `${openRouter}${free ? "free model" : "paid model"}`;
}

function Item({
  checked,
  children,
  note,
  onPress,
}: {
  checked: boolean;
  children: ReactNode;
  note?: string | undefined;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      className={menuItemClassName()}
      onClick={onPress}
    >
      <span className="studio-chat-tick" aria-hidden="true">
        {checked && <CheckIcon />}
      </span>
      <span>
        {children}
        {note && <small>{note}</small>}
      </span>
    </button>
  );
}

const sourceNote = (entry: Source) =>
  entry.source === "subscription"
    ? copy.subscriptionStates[entry.state]
    : entry.state === "not-connected"
      ? "Not connected"
      : "";

function OpenRouterItems({
  account,
  session,
  close,
}: {
  account: ChatAccount;
  session: Conversation;
  close: () => void;
}) {
  const settings = useStudioValue(account.settings);
  useStudioValue(account.offer);
  useStudioValue(session.entries);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const free = account.isFree();
  const spent = session.spent();
  const name = account.model()?.name ?? settings?.model ?? undefined;
  const current =
    settings?.model === null
      ? `${name}, the default${free ? " for now" : ""}`
      : name;
  const list = (kind: "paid" | "free") => {
    account.choosing.set(kind);
    close();
  };

  /** One change at a time. The menu stays open to say when it failed. */
  async function save(work: Promise<boolean>, failed: string, then = close) {
    setSaving(true);
    setProblem("");
    const done = await work;
    setSaving(false);
    if (done) then();
    else setProblem(failed);
  }

  return (
    <>
      <p>Your OpenRouter account. Paid models bill to it.</p>
      <Item
        checked={free === true}
        note={free ? current : "Choose one from the list."}
        onPress={() => list("free")}
      >
        Free model
      </Item>
      <Item
        checked={free === false}
        note={
          free === false ? current : "Choose one from the list, with prices."
        }
        onPress={() => list("paid")}
      >
        Paid model
      </Item>
      <p>{copy.freeNotice}</p>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={settings?.privateOnly ?? false}
        aria-disabled={saving || !settings || undefined}
        className={menuItemClassName()}
        onClick={() => {
          if (saving || !settings) return;
          void save(
            account.change({ privateOnly: !settings.privateOnly }),
            "Studio couldn't save that. Try again.",
            () => {},
          );
        }}
      >
        <span>
          Private models only
          <small>Refuses providers that keep or train on messages.</small>
        </span>
        <span className={toggleClassName()} aria-hidden="true" />
      </button>
      {spent > 0 && <p>This conversation cost {dollars(spent, 3)} so far.</p>}
      {problem && <p role="alert">{problem}</p>}
      <div className={menuDividerClassName()} role="separator" />
      <button
        type="button"
        role="menuitem"
        className={menuItemClassName()}
        aria-disabled={saving || undefined}
        onClick={() => {
          if (saving) return;
          void save(
            account.disconnect(),
            "Studio couldn't disconnect. You are still connected; try again.",
          );
        }}
      >
        <span className="studio-chat-tick" aria-hidden="true" />
        <span>Disconnect OpenRouter</span>
      </button>
    </>
  );
}

export function SourceBadge({
  account,
  session,
}: {
  account: ChatAccount;
  session: Conversation;
}) {
  const [wanted, setWanted] = useState(false);
  const open = useDismissable(wanted, () => setWanted(false));
  const sources = useStudioValue(account.sources);
  useStudioValue(account.picked);
  useStudioValue(account.settings);
  useStudioValue(account.offer);
  const current = account.source();
  const connected = account.isConnected();
  if (!current) return null;
  const shown = label(account);
  const inside = (
    <>
      <span className={dotClassName()} aria-hidden="true" />
      <span>
        {shown.startsWith(openRouter) ? (
          <>
            <span className="studio-chat-src-origin">{openRouter}</span>
            {shown.slice(openRouter.length)}
          </>
        ) : (
          shown
        )}
      </span>
    </>
  );
  // Nothing to choose, and nothing to disconnect.
  if (sources.length < 2 && !connected)
    return current === "openrouter" ? null : (
      <span className="studio-chat-src">{inside}</span>
    );
  const close = () => setWanted(false);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setWanted(next);
        if (next) void account.refresh();
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className="studio-chat-src"
          data-off={(current === "openrouter" && !connected) || undefined}
          aria-haspopup="menu"
          aria-label={`Model source: ${shown}. Change${connected ? " or disconnect" : ""}`}
        >
          {inside}
        </button>
      </Popover.Trigger>
      {/* The menu keeps to the edge of the chat, not to that of the badge. It
          comes after the button, which would otherwise be the anchor. */}
      <Popover.Anchor className="studio-chat-edge" />
      <Popover.Portal>
        <Popover.Content
          role="menu"
          aria-label="Model source"
          align="end"
          alignOffset={7}
          sideOffset={1}
          collisionPadding={12}
          data-studio-dialog=""
          className={menuClassName("studio-preview studio-chat-sources")}
          onKeyDown={moveFocus}
        >
          {sources.length > 1 && (
            <>
              <p>Who answers</p>
              {sources.map((entry) => {
                const { source } = entry;
                return source === "recorded" ? null : (
                  <Item
                    key={source}
                    checked={source === current}
                    note={sourceNote(entry)}
                    onPress={() => {
                      account.choose(source);
                      close();
                    }}
                  >
                    {copy.sourceNames[source]}
                  </Item>
                );
              })}
            </>
          )}
          {sources.length > 1 && current === "openrouter" && connected && (
            <div className={menuDividerClassName()} role="separator" />
          )}
          {current === "openrouter" && connected && (
            <OpenRouterItems
              account={account}
              session={session}
              close={close}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
