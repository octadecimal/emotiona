import { Panel, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import type { ElementLink, Target } from "mechanaria-studio-editing/selection";
import { elementKey } from "mechanaria-studio-editing/rail-links";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Tree } from "mechanaria-studio-parts/tree";
import type { TreeNode } from "mechanaria-studio-parts/tree";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

export interface RailNode extends TreeNode {
  readonly target?: Target;
  readonly open?: boolean;
  readonly activate?: "open";
  readonly children?: readonly RailNode[];
}

export function elementId(link: ElementLink): string {
  return "element:" + elementKey(link);
}

export function targetId(target: Target): string {
  switch (target.kind) {
    case "element":
      return elementId(target);
    case "module":
      return target.path;
    case "orchestration":
    case "block":
      return target.kind + ":" + target.at;
    case "scene":
      return "scene:" + target.scene;
    case "system":
      return "system:" + target.name;
    default:
      return target.kind;
  }
}

export function RailPanel({
  title,
  description,
  badge,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly badge?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Panel className="ui-studio-rail-panel" aria-label={title}>
      <PanelHeader className="ui-studio-rail-heading">
        <h2 className="ui-eyebrow">{title}</h2>
        {badge}
      </PanelHeader>
      <PanelBody className="ui-studio-rail-description">
        {description}
      </PanelBody>
      {children}
    </Panel>
  );
}

export function RailTree({
  label,
  nodes,
  selected,
  selection,
  reveal,
  className,
}: {
  readonly label: string;
  readonly nodes: readonly RailNode[];
  readonly selected: Target;
  readonly selection: Studio["selection"];
  readonly reveal: readonly string[];
  readonly className?: string;
}) {
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const tree = useRef<HTMLDivElement>(null);
  const lastSelected = useRef<string>(null);
  const rows = new Map<string, RailNode>();
  const parents = new Map<string, string>();
  function index(items: readonly RailNode[], parent?: string) {
    for (const node of items) {
      rows.set(node.id, node);
      if (parent !== undefined) parents.set(node.id, parent);
      if (node.children) index(node.children, node.id);
    }
  }
  index(nodes);

  const selectedId = targetId(selected);
  const selectionChanged = lastSelected.current !== selectedId;
  const opened = new Set<string>();
  if (selectionChanged) {
    for (const id of reveal) {
      for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
        opened.add(parent);
      }
    }
  }
  const expanded = new Set(
    [...rows.values()]
      .filter(({ id, open }) => opened.has(id) || (folds.get(id) ?? open))
      .map(({ id }) => id),
  );

  useLayoutEffect(() => {
    if (!selectionChanged) return;
    lastSelected.current = selectedId;
    if (opened.size) {
      setFolds(
        (current) =>
          new Map([
            ...current,
            ...Array.from(opened, (id) => [id, true] as const),
          ]),
      );
    }
    const container = tree.current;
    const scroller = container?.closest(".ui-studio-rail-scroll");
    const first = reveal.find((id) => rows.has(id));
    if (!container || !scroller || first === undefined) return;
    const row = [
      ...container.querySelectorAll<HTMLElement>("[data-node-id]"),
    ].find((entry) => entry.dataset.nodeId === first)?.firstElementChild;
    if (!row) return;
    const bounds = scroller.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) scroller.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom)
      scroller.scrollTop += item.bottom - bounds.bottom;
  });

  return (
    <Tree
      ref={tree}
      aria-label={label}
      {...(className && { className })}
      nodes={nodes}
      selected={selectedId}
      expanded={expanded}
      onSelect={(id) => {
        const node = rows.get(id);
        if (node?.target) {
          if (node.activate !== "open" || !selection.canOpen(node.target))
            selection.select(node.target);
          else selection.open(node.target);
        } else if (node?.children?.length) {
          setFolds((current) => new Map(current).set(id, !expanded.has(id)));
        }
      }}
      onExpand={(id, open) =>
        setFolds((current) => new Map(current).set(id, open))
      }
    />
  );
}
