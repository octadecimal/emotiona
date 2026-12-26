// What the preview outlines for a selection.
import type { ModuleNode, Reading } from "../document/index.ts";
import type { Mark } from "../preview/index.ts";
import { nodeAt } from "../reading/index.ts";
import type { ElementLink, Target } from "../selection/index.ts";

export function marksFor(selected: Target, { top }: Reading): readonly Mark[] {
  if (selected.kind === "element") {
    const { scene, element } = selected;
    return [{ element: { scene, element }, look: "selected" }];
  }
  if (selected.kind !== "module") return [];
  const node = nodeAt(top, selected.path);
  if (!node) return [];
  return onePerElement(
    node.kind === "module" ? partsOf(node) : rootsUnder(node),
  );
}

/** A module's root and the parts set for it have a label. The others have none. */
function partsOf({ references }: ModuleNode): Mark[] {
  return references.flatMap(({ name, target, from }): Mark[] => {
    if (!target || !("element" in target)) return [];
    const element = { scene: target.scene, element: target.element };
    if (name === "root") return [{ element, look: "root", label: name }];
    return from === "name"
      ? [{ element, look: "part" }]
      : [{ element, look: "chosen", label: name }];
  });
}

/** The root of every module in a group, with the module's name. */
function rootsUnder({ children }: ModuleNode): Mark[] {
  return children.flatMap((child) => {
    if (child.kind !== "module") return rootsUnder(child);
    return partsOf(child)
      .filter(({ look }) => look === "root")
      .map((mark) => ({ ...mark, label: child.title }));
  });
}

const rank: readonly Mark["look"][] = ["root", "chosen", "part"];

/** One mark for each element, the strongest look, with the labels of that look. */
function onePerElement(marks: readonly Mark[]): Mark[] {
  const found = new Map<string, Mark[]>();
  for (const mark of marks) {
    const { scene, element }: ElementLink = mark.element;
    const key = JSON.stringify([scene, element]);
    found.set(key, [...(found.get(key) ?? []), mark]);
  }
  return [...found.values()].flatMap((same) => {
    const [first] = same.toSorted(
      (a, b) => rank.indexOf(a.look) - rank.indexOf(b.look),
    );
    if (!first) return [];
    const labels = same.flatMap(({ look, label }) =>
      look === first.look && label !== undefined ? [label] : [],
    );
    const label = [...new Set(labels)].join(", ");
    return [{ ...first, ...(label && { label }) }];
  });
}
