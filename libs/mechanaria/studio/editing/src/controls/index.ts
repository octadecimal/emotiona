import type { ModuleNode, ReferenceRow } from "../document/index.ts";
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
