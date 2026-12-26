// How a chat card opens another game. The host owns that, so it asks first when
// an unsaved game would be lost. Apart from the dock, so that Studio's first
// load holds none of the chat.

import { createContext } from "react";
import type { HomeChatSession } from "./session";
import type { StudioSource } from "../../model/registry";

export interface ConversationScope {
  readonly owner: string;
  /** A tab-local identity, retained only when Studio can reopen the draft. */
  readonly draft: string;
  readonly game: string | undefined;
}

export interface GameOpener {
  readonly conversation?: ConversationScope;
  /** The in-memory Home transcript for the game it just created. */
  readonly initialChat?: HomeChatSession;
  /** Studio's starter games. */
  readonly starters: readonly StudioSource[];
  /**
   * Opens a game as New game does. `opened` runs once it replaces the open one,
   * and never when the person keeps that. Focus returns to `trigger` then.
   */
  readonly open: (
    source: StudioSource,
    trigger: HTMLElement,
    opened?: () => void,
    conversation?: HomeChatSession,
  ) => void;
}

/** Null where no game can be opened, which hides the buttons that would. */
export const GameOpenerContext = createContext<GameOpener | null>(null);
