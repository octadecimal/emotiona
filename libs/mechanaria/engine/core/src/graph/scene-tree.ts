/**
 * One element of a scene, as far as finding parts needs it. A scene reader gives more,
 * and what it gives can be passed in as it is.
 */
export interface SceneNode {
  readonly id: string;
  /** What a reference that is not set looks for. Two elements may share a name. */
  readonly name: string;
  readonly children: readonly SceneNode[];
}

export interface SceneTree {
  readonly elements: readonly SceneNode[];
}

/** The trees of a game's scenes, by scene id. */
export type SceneTrees = Readonly<Record<string, SceneTree>>;

export function elementWith(
  id: string,
  elements: readonly SceneNode[],
): SceneNode | undefined {
  for (const element of elements) {
    const found =
      element.id === id ? element : elementWith(id, element.children);
    if (found) return found;
  }
  return undefined;
}

/** The parts of a name under an element that are the fewest steps away from it. */
export function nearestParts(name: string, root: SceneNode): SceneNode[] {
  let level = root.children;
  while (level.length > 0) {
    const found = level.filter((element) => element.name === name);
    if (found.length > 0) return found;
    level = level.flatMap(({ children }) => children);
  }
  return [];
}
