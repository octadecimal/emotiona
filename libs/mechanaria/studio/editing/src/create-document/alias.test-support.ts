// The stand-in's game, with a group that shows one setting under two names.
import { defineGroup } from "mechanaria-engine-core/contract";
import { openStudio } from "../open-studio/index.ts";
import {
  openStandIn,
  standInGame,
  standInMath,
  standInScenes,
  standInWorld,
  type StandIn,
} from "../stand-in/index.ts";
import { createStore } from "../store/index.ts";

export async function openWithAlias(): Promise<StandIn> {
  const libraries = standInWorld.libraries.map((library) =>
    "group" in library
      ? defineGroup({
          ...library.group,
          exposes: {
            ...library.group.exposes,
            settings: {
              ...library.group.exposes.settings,
              delay: { child: "counter", setting: "time" },
            },
          },
        })
      : library,
  );
  const document = structuredClone(standInGame);
  Object.assign(document.frontend.children.meter.settings, { time: 900 });
  const parts = await openStandIn({ document });
  const opened = await openStudio({
    storage: parts.storage,
    preview: parts.preview,
    sounds: parts.sounds,
    scenes: createStore(standInScenes),
    rounds: [],
    math: standInMath,
    world: { ...standInWorld, libraries },
    canOpen: () => true,
  });
  if (!opened.ok) throw new Error(JSON.stringify(opened.problems));
  return { ...parts, studio: opened.value };
}
