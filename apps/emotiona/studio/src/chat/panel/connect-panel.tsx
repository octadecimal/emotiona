import { Button, buttonClassName } from "@slotbench/ui/button";
// The step before a chat over OpenRouter: what connecting means, the sign-in on
// its way, and how it ended.

import { useLayoutEffect, useRef } from "react";
import { useStudioValue } from "../../model/draft";
import type { ChatAccount } from "./account";
import * as copy from "./copy";
import { focusIsHere, useFocusRequest } from "./focus";
import { LinkIcon } from "./icons";
import type { ChatSurface } from "./surface";

/** Whether the panel takes the place of the field. */
export function useNeedsConnection(account: ChatAccount): boolean {
  const flow = useStudioValue(account.flow);
  useStudioValue(account.picked);
  useStudioValue(account.sources);
  return (
    account.source() === "openrouter" &&
    (!account.isConnected() || flow.kind !== "idle")
  );
}

export function KeysLink({ children }: { children: string }) {
  return (
    <a
      className="studio-chat-link"
      href={copy.openRouterKeys}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

export function ConnectPanel({
  account,
  surface,
}: {
  account: ChatAccount;
  surface: ChatSurface;
}) {
  const flow = useStudioValue(account.flow);
  useStudioValue(account.offer);
  const main = useRef<HTMLButtonElement>(null);
  const waiting = flow.kind === "waiting";
  useFocusRequest(surface, "input", main);
  // Connect and Cancel take each other's place, and the focus with it.
  useLayoutEffect(() => {
    if (surface.open.get() && focusIsHere())
      main.current?.focus({ preventScroll: true });
  }, [surface, waiting]);

  if (waiting)
    return (
      <div className="studio-chat-connect">
        <span aria-hidden="true">
          <LinkIcon size={20} />
        </span>
        <div role="status">
          <h3>Finishing sign-in…</h3>
          <p>
            {flow.url
              ? "Your browser blocked the new tab. Open OpenRouter with this link, sign in, then come back here."
              : "Sign in to OpenRouter in the tab that opened, then come back here. If you closed it, cancel and connect again."}
          </p>
          {flow.cancelFailed && (
            <p>Studio couldn't cancel. Check your connection and try again.</p>
          )}
        </div>
        <div className="studio-chat-acts">
          {flow.url && (
            <a
              className={buttonClassName({ variant: "secondary" })}
              href={flow.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open OpenRouter
            </a>
          )}
          <button
            ref={main}
            type="button"
            className={buttonClassName({ className: "studio-chat-sm" })}
            aria-disabled={flow.cancelling || undefined}
            onClick={() => void account.cancel()}
          >
            Cancel
          </button>
        </div>
      </div>
    );

  const ended = flow.kind === "ended" ? flow.why : undefined;
  const subscription = account.has("subscription");
  return (
    <div className="studio-chat-connect">
      <span aria-hidden="true">
        <LinkIcon size={20} />
      </span>
      {ended && (
        <p className="studio-chat-ended" role="status">
          {copy.connectEndings[ended]}{" "}
          {ended === "disconnected" && (
            <KeysLink>Delete it at OpenRouter</KeysLink>
          )}
        </p>
      )}
      <h3>Connect OpenRouter</h3>
      <p>
        The chat runs on your own OpenRouter account, a service that gives
        access to many AI models: usage bills to that account, or is free on a
        free model.
      </p>
      <p>{copy.defaultNote(account.defaultModel()?.free)}</p>
      <p>{copy.freeNotice}</p>
      <div className="studio-chat-acts">
        <button
          ref={main}
          type="button"
          className={buttonClassName({ variant: "secondary" })}
          onClick={() => void account.connect()}
        >
          Connect OpenRouter
        </button>
        <Button
          type="button"
          onClick={() => {
            account.dismiss();
            if (subscription) {
              account.choose("subscription");
              surface.focusOn("input");
            } else if (account.isConnected()) surface.focusOn("input");
            else surface.close();
          }}
        >
          {subscription ? "Use your subscription" : "Not now"}
        </Button>
      </div>
    </div>
  );
}
