import { mustPass } from "mechanaria-engine-core/contract";
import { engineFields } from "mechanaria-engine-core/engine";
import { checkMathFacts } from "mechanaria-engine-core/math";
import { clock } from "mechanaria-engine-core/systems/clock";
import { assets } from "mechanaria-engine-core/systems/frontend/assets";
import { audio } from "mechanaria-engine-core/systems/frontend/audio";
import { input } from "mechanaria-engine-core/systems/frontend/input";
import { network } from "mechanaria-engine-core/systems/frontend/network";
import { stage } from "mechanaria-engine-core/systems/frontend/stage";
import { openStudio } from "mechanaria-studio-editing/open-studio";
import { createPreview, readScenes } from "mechanaria-studio-preview";
import facts from "../sample/math-facts.json" with { type: "json" };
import { manifest, rounds, scenes } from "./pocket-lines.ts";
import { registry } from "./registry.ts";
import { gameFileStorage } from "./storage.ts";
import type { View } from "./view.ts";

export function open(place: HTMLElement, views: readonly View[]) {
  const { sounds, stop, ...preview } = createPreview({
    place,
    libraries: registry,
    scenes,
    manifest,
    assetsAt: new URL("/", location.href).href,
  });
  const result = openStudio({
    preview,
    storage: gameFileStorage,
    scenes: readScenes(scenes),
    rounds,
    sounds,
    math: mustPass("The math facts", checkMathFacts(facts)),
    world: {
      libraries: registry,
      systems: [stage, assets, audio, input, network, clock].map(
        ({ descriptor }) => descriptor,
      ),
      engineFields,
    },
    canOpen: (target) => views.some((view) => view.opens?.(target)),
  });
  return { stop, result };
}
