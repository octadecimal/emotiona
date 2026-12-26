import type { Problem, ValueType } from "../contract/index.ts";
import { own } from "./face.ts";
import type { Game } from "./game.ts";

/** What a game must hold when a value names it. */
export type Named = Pick<Game, "scenes" | "sounds">;

/** The scene or sound that a value names, when the game lacks it. */
export function missingProblems(
  { scenes, sounds }: Named,
  type: ValueType,
  value: unknown,
  at: string,
): Problem[] {
  const id =
    type === "element" ? (value as { scene?: unknown } | null)?.scene : value;
  if (typeof id !== "string") return [];
  if (type === "sound" && !own(sounds, id)) {
    return [{ rule: 18, at, message: `The sound bank has no "${id}".` }];
  }
  if ((type === "scene" || type === "element") && !own(scenes, id)) {
    return [{ rule: 18, at, message: `The game has no scene "${id}".` }];
  }
  return [];
}
