// Where the keyboard is in the chat.

import { useLayoutEffect } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { useStudioValue } from "../../model/draft";
import type { ChatSurface, FocusTarget } from "./surface";

export const chatParts =
  ".studio-chat-bar, .studio-chat-column, .studio-chat-phone, .studio-chat-sheet, .studio-chat-sources";

/** Whether the focus is in the chat or nowhere, so it may be moved. */
export function focusIsHere() {
  const focused = document.activeElement;
  return (
    !focused || focused === document.body || focused.closest(chatParts) !== null
  );
}

/** Focuses the control when the surface asks for it. */
export function useFocusRequest(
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

/** Up, Down, Home and End move between the buttons of a menu or a list. */
export function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "button:not(:disabled), a[href]",
    ),
  ];
  const at = buttons.findIndex((button) => button === document.activeElement);
  const next = {
    ArrowDown: at + 1,
    ArrowUp: at < 0 ? -1 : at - 1 + buttons.length,
    Home: 0,
    End: -1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  buttons.at(next % buttons.length)?.focus();
}
