import {
  check,
  groupSchema,
  linkSchema,
  mustPass,
  published,
  type Library,
  type Link,
  type ReferenceTarget,
} from "mechanaria-engine-core/contract";
import {
  checkGame,
  circularLinks,
  faceOf,
  type Face,
  type Game,
  type World,
} from "mechanaria-engine-core/document";
import { bankOf, defaultSounds } from "./sounds.ts";
import type { Scene, SceneElement } from "mechanaria-engine-frontend/scene";

export type Scenes = Readonly<
  Record<string, Pick<Scene, "elements" | "revision">>
>;

/** What a person chose for a library, as a link in a game document holds it. */
export const choicesSchema = linkSchema.pick({
  settings: true,
  references: true,
});
export type Choices = Pick<Link, "settings" | "references">;

/** The one child of the game. */
export const child = "library";

export interface LibraryGame {
  readonly game: Game;
  /** Undefined when the library links to itself. Its graph says so. */
  readonly face: Face | undefined;
  /** What the game sets, chosen or by default. */
  readonly choices: Choices;
}

/** The smallest game that runs a module or a group, for the frontend. */
export function gameOf(
  library: Library,
  world: World,
  scenes: Scenes,
  chosen: Choices,
): LibraryGame {
  const { name, version, title } = published(library);
  const link = { library: name, version, orchestrations: {}, ...chosen };
  const face = isCircular(link, world) ? undefined : faceOf(link, world);
  const choices = {
    ...chosen,
    references: {
      ...defaultRoots(face?.references ?? {}, scenes),
      ...(face ? defaultSounds(link, world) : {}),
      ...chosen.references,
    },
  };
  const game = mustPass(
    "The game of the workbench",
    checkGame({
      schemaVersion: 1,
      title,
      // The workbench runs no math.
      math: { identity: "0".repeat(64) },
      scenes: Object.fromEntries(
        Object.entries(scenes).map(([id, { revision }]) => [id, { revision }]),
      ),
      stage: [],
      sounds: bankOf(world.libraries),
      frontend: { children: { [child]: { ...link, ...choices } } },
      backend: {},
    }),
  );
  return { game, face, choices };
}

function isCircular(link: Choices & { library: string }, world: World) {
  const group = check(groupSchema, { children: { [child]: link } });
  return circularLinks(mustPass("The library", group), "", world).length > 0;
}

/**
 * An element for each `root` of a library: the innermost one that has every part the
 * module there names. Modules with the same parts each take another one, while there are
 * enough. The parts themselves are left to the graph, which finds them under the root.
 */
export function defaultRoots(
  references: Face["references"],
  scenes: Scenes,
): Record<string, ReferenceTarget> {
  const taken = new Set<string>();
  const roots: Record<string, ReferenceTarget> = {};
  for (const name of rootsIn(references)) {
    const module = name.slice(0, -root.length);
    const parts = Object.entries(references).flatMap(([other, reference]) =>
      reference.kind === "element" &&
      reference.part !== undefined &&
      other.startsWith(module) &&
      !other.slice(module.length).includes(".")
        ? [reference.part]
        : [],
    );
    const found = elementsWith(parts, scenes);
    const keyOf = (target: ReferenceTarget) => JSON.stringify([parts, target]);
    const free = found.find((target) => !taken.has(keyOf(target))) ?? found[0];
    if (!free) continue;
    taken.add(keyOf(free));
    roots[name] = free;
  }
  return roots;
}

const root = "root";

/** The names of the references that are the root of a module, at any depth. */
export function rootsIn(references: Face["references"]): string[] {
  return Object.keys(references).filter(
    (name) => name === root || name.endsWith(`.${root}`),
  );
}

function elementsWith(
  parts: readonly string[],
  scenes: Scenes,
): ReferenceTarget[] {
  const hasAll = ({ children }: SceneElement) => {
    const below = children.flatMap(withChildren);
    return parts.every((part) => below.some(({ name }) => name === part));
  };
  const found = Object.entries(scenes).flatMap(([scene, { elements }]) =>
    elements
      .flatMap(withChildren)
      .filter(
        (element) =>
          hasAll(element) &&
          (parts.length === 0 || !element.children.some(hasAll)),
      )
      .map(({ id }) => ({ scene, element: id })),
  );
  // Without parts every element would do, and the first one is as good as any.
  return parts.length === 0 ? found.slice(0, 1) : found;
}

/** An element and everything in it, front first. */
export function withChildren(element: SceneElement): SceneElement[] {
  return [element, ...element.children.flatMap(withChildren)];
}
