import { use } from "react";
import type { NotBuilt } from "../new-game";
import { GameOpenerContext } from "./open-game";

/** The starter game to begin from, when Studio can't build the one described. */
export function StarterOffer({ starter }: { starter: NotBuilt["template"] }) {
  const opener = use(GameOpenerContext);
  const source = opener?.starters.find(({ id }) => id === starter.id);
  if (!opener || !source) return null;
  return (
    <div className="studio-chat-actions">
      <button
        type="button"
        className="button button-secondary studio-chat-sm"
        onClick={({ currentTarget }) => opener.open(source, currentTarget)}
      >
        Start from {starter.name}
      </button>
    </div>
  );
}
