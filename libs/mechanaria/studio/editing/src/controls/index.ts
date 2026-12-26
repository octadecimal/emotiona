import type { Game, ResolvedGroup } from "../core/index.ts";
import type { ModuleNode, ReferenceRow } from "../document/index.ts";
import { writtenAt } from "../reading/index.ts";
import type { StudioElement, StudioScene } from "../scenes/index.ts";
import type { ElementLink } from "../selection/index.ts";

export interface Controller {
  readonly module: ModuleNode;
  readonly reference: ReferenceRow;
}

/** The module references that point to this element, in document order. */
export function controllersOf(
  top: ModuleNode,
  element: ElementLink,
): Controller[] {
  if (top.kind !== "module") {
    return top.children.flatMap((child) => controllersOf(child, element));
  }
  return top.references.flatMap((reference) => {
    const target = reference.target;
    return target &&
      "element" in target &&
      target.scene === element.scene &&
      target.element === element.element
      ? [{ module: top, reference }]
      : [];
  });
}

function pathTo(
  elements: readonly StudioElement[],
  id: string,
): readonly StudioElement[] {
  for (const element of elements) {
    if (element.id === id) return [element];
    const path = pathTo(element.children, id);
    if (path.length) return [element, ...path];
  }
  return [];
}

export function elementPath(
  scenes: Readonly<Record<string, StudioScene>>,
  target: ElementLink,
) {
  const scene = Object.hasOwn(scenes, target.scene)
    ? scenes[target.scene]
    : undefined;
  return pathTo(scene?.elements ?? [], target.element);
}

export function roots({ children }: ModuleNode) {
  return children.flatMap(function descend(child): Controller[] {
    if (child.kind !== "module") return child.children.flatMap(descend);
    const reference = child.references.find(({ name }) => name === "root");
    return reference ? [{ module: child, reference }] : [];
  });
}

export function sealedParent(
  top: ModuleNode,
  path: string,
): ModuleNode | undefined {
  function find(
    node: ModuleNode,
    parent?: ModuleNode,
  ): { parent: ModuleNode | undefined } | undefined {
    if (node.path === path) return { parent };
    const nearest = node.kind === "group" && node.library ? node : parent;
    for (const child of node.children) {
      const found = find(child, nearest);
      if (found) return found;
    }
    return undefined;
  }
  return find(top)?.parent;
}

export function orchestrationOverrides(
  game: Game,
  graph: ResolvedGroup,
  node: ModuleNode,
) {
  function find(group: ResolvedGroup): ResolvedGroup | undefined {
    if (group.place.path === node.path) return group;
    for (const child of Object.values(group.children)) {
      if (!("children" in child)) continue;
      const found = find(child);
      if (found) return found;
    }
    return undefined;
  }
  const group = node.inside ? undefined : find(graph);
  const link = group && writtenAt(game, group.place.at);
  return link ? Object.entries(link.orchestrations) : [];
}
