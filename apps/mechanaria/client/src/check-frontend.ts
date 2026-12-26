import type { Game } from "mechanaria-engine-core/document";
import { engineFields } from "mechanaria-engine-core/engine";
import { gameCheck, type GameCheck } from "mechanaria-engine-core/game-check";
import { checkMathFacts } from "mechanaria-engine-core/math";
import { mustPass } from "mechanaria-engine-core/contract";
import { assets } from "mechanaria-engine-core/systems/frontend/assets";
import { audio } from "mechanaria-engine-core/systems/frontend/audio";
import { clock } from "mechanaria-engine-core/systems/clock";
import { input } from "mechanaria-engine-core/systems/frontend/input";
import { network } from "mechanaria-engine-core/systems/frontend/network";
import { stage } from "mechanaria-engine-core/systems/frontend/stage";
import facts from "mechanaria-pocket-lines/math/facts.json" with { type: "json" };
import { registry } from "./registry.ts";
import { scenes } from "./start-systems.ts";

/** Says what is wrong with the frontend of a game, before anything of it runs. */
export function checkFrontend(game: Game): GameCheck {
  const { errors, warnings } = gameCheck({
    game,
    side: "frontend",
    world: {
      libraries: registry,
      systems: [stage, assets, audio, input, network, clock].map(
        ({ descriptor }) => descriptor,
      ),
      engineFields,
    },
    math: mustPass("The math facts", checkMathFacts(facts)),
    scenes,
  });
  const revisions = new Map(
    Object.entries(scenes).map(([id, { revision }]) => [id, revision]),
  );
  // A scene that the page does not have is an error of the check already.
  const others = Object.entries(game.scenes).filter(
    ([id, { revision }]) => (revisions.get(id) ?? revision) !== revision,
  );
  return {
    warnings,
    errors: [
      ...errors,
      ...others.map(([id, { revision }]) => ({
        rule: "schema" as const,
        at: `scenes/${id}/revision`,
        message: `The game is made for revision ${revision}, and this is ${revisions.get(id)}.`,
      })),
    ],
  };
}
