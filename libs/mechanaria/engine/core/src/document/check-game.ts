import {
  check,
  type Checked,
  type Group,
  type Problem,
} from "../contract/index.ts";
import { groupProblems } from "./check-group.ts";
import type { World } from "./face.ts";
import { gameSchema, type Game, type GraphSide } from "./game.ts";
import { missingProblems } from "./missing.ts";

/** Checks the document by itself. Each app then checks its own graph with `checkGraph`. */
export function checkGame(json: unknown): Checked<Game> {
  return check(gameSchema, json, (game) => [
    ...game.stage.flatMap((scene, index) =>
      missingProblems(game, "scene", scene, `stage/${index}`),
    ),
    ...Object.entries(game.scenes).flatMap(([scene, { plays }]) =>
      plays.flatMap((sound, index) =>
        missingProblems(game, "sound", sound, `scenes/${scene}/plays/${index}`),
      ),
    ),
    ...targetProblems(game, game.frontend, "frontend"),
    ...targetProblems(game, game.backend, "backend"),
  ]);
}

/**
 * Checks one graph of the document against what its side publishes. No library sees the
 * descriptors of both sides, so each side checks its own.
 */
export function checkGraph(
  game: Game,
  side: GraphSide,
  world: World,
): Problem[] {
  return groupProblems(game[side], side, world, game);
}

/** Checks the scenes and sounds that the document's own references point at. */
function targetProblems(game: Game, group: Group, at: string): Problem[] {
  return Object.entries(group.children).flatMap(([name, child]) => {
    const where = `${at}/children/${name}`;
    if ("group" in child) {
      return targetProblems(game, child.group, `${where}/group`);
    }
    return Object.entries(child.references).flatMap(([reference, target]) => {
      const path = `${where}/references/${reference}`;
      return "sound" in target
        ? missingProblems(game, "sound", target.sound, `${path}/sound`)
        : missingProblems(game, "scene", target.scene, `${path}/scene`);
    });
  });
}
