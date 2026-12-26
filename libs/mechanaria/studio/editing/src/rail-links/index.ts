import type { ModuleNode } from "../document/index.ts";
import type { ElementLink } from "../selection/index.ts";

export function elementKey({ scene, element }: ElementLink): string {
  return JSON.stringify([scene, element]);
}

/** Read effective module references once, without counting the group's aliases again. */
export function railLinks(top: ModuleNode) {
  const links = new Map<
    string,
    { path: string; title: string; part: string }[]
  >();
  function visit(node: ModuleNode) {
    for (const child of node.children) visit(child);
    if (node.kind !== "module") return;
    for (const { name, target } of node.references) {
      if (!target || !("element" in target)) continue;
      const key = elementKey(target);
      const link = { path: node.path, title: node.title, part: name };
      const list = links.get(key);
      if (list) list.push(link);
      else links.set(key, [link]);
    }
  }
  visit(top);
  return links;
}
