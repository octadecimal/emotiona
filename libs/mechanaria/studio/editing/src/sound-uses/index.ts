// Who plays each sound of a game. The core's check does not ask.
import { facesInside, offerOf, own } from "mechanaria-engine-core/document";
import { blocksOf, orchestrationsIn } from "mechanaria-engine-core/graph";
import type { ModuleNode, Reading } from "../document/index.ts";
import type { Game } from "../core/index.ts";
import type { Target } from "../selection/index.ts";

/** One thing that names a sound, so that it may play it. */
export interface SoundUse {
  readonly by: "module" | "orchestration" | "scene" | "field";
  /** The module's title, the orchestration's, the scene's id or the field's name. */
  readonly title: string;
  /** For a module, what the sound is to it, as in `Stop sound`. */
  readonly part?: string;
  /** Where to see it. */
  readonly target: Target;
}

type Add = (sound: unknown, use: SoundUse) => void;

/** Every sound of the game's bank, with everything that uses it. */
export function soundUses(
  game: Game,
  reading: Reading,
): ReadonlyMap<string, readonly SoundUse[]> {
  const uses = new Map(
    Object.keys(game.sounds).map((id): [string, SoundUse[]] => [id, []]),
  );
  const add: Add = (sound, use) => {
    if (typeof sound === "string") uses.get(sound)?.push(use);
  };
  moduleUses(reading.top, add);
  orchestrationUses(reading, add);
  for (const [scene, { plays }] of Object.entries(game.scenes)) {
    for (const sound of plays) {
      add(sound, {
        by: "scene",
        title: scene,
        target: { kind: "scene", scene },
      });
    }
  }
  // A field that starts as a sound may be played by its name.
  for (const [name, { type, start }] of Object.entries(reading.fields)) {
    if (type === "sound") {
      add(start, { by: "field", title: name, target: { kind: "game" } });
    }
  }
  return uses;
}

/** A group only repeats the references of its modules, so only those count. */
function moduleUses(node: ModuleNode, add: Add): void {
  for (const child of node.children) moduleUses(child, add);
  if (node.kind !== "module") return;
  for (const { target, reference } of node.references) {
    if (target && "sound" in target) {
      add(target.sound, {
        by: "module",
        title: node.title,
        part: reference.title,
        target: { kind: "module", path: node.path },
      });
    }
  }
}

/** The blocks that pass a sound to a trigger, or set a field that holds one. */
function orchestrationUses({ graph, world, fields }: Reading, add: Add): void {
  for (const written of orchestrationsIn(graph)) {
    const { orchestration, at, group } = written;
    // What it runs or calls is listed for itself.
    const direct = blocksOf(written).filter((found) =>
      found.at.startsWith(`${at}/do/`),
    );
    const named = new Set<unknown>();
    for (const { block } of direct) {
      if (block.block === "set") {
        if (own(fields, block.field)?.type === "sound" && "value" in block.to) {
          named.add(block.to.value);
        }
      } else if (block.block === "call") {
        const faces = facesInside(group.group, world);
        const offer = offerOf(block.target, faces, world.systems);
        const parameters = own(offer?.triggers, block.trigger)?.with;
        for (const [name, value] of Object.entries(block.with)) {
          if (own(parameters, name)?.type === "sound" && "value" in value) {
            named.add(value.value);
          }
        }
      }
    }
    for (const sound of named) {
      add(sound, {
        by: "orchestration",
        title: orchestration.title,
        target: { kind: "orchestration", at },
      });
    }
  }
}
