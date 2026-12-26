import { Panel, PanelBody, PanelHeader } from "@slotbench/ui/panel";
import type { ElementLink, Target } from "mechanaria-studio-editing/selection";
import { elementKey } from "mechanaria-studio-editing/rail-links";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Tree } from "mechanaria-studio-parts/tree";
import type { TreeNode } from "mechanaria-studio-parts/tree";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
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
    case "sound":
      return "sound:" + target.sound;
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

export const RailTree = memo(function RailTree({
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
  const { rows, parents } = useMemo(() => {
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
    return { rows, parents };
  }, [nodes]);

  const selectedId = targetId(selected);
  const expanded = useMemo(
    () =>
      new Set(
        [...rows.values()]
          .filter(({ id, open }) => folds.get(id) ?? open)
          .map(({ id }) => id),
      ),
    [folds, rows],
  );

  useLayoutEffect(() => {
    if (lastSelected.current === selectedId) return;
    const opened = new Map<string, boolean>();
    for (const id of reveal) {
      for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
        if (!expanded.has(parent)) opened.set(parent, true);
      }
    }
    if (opened.size) {
      setFolds((current) => new Map([...current, ...opened]));
      return;
    }
    lastSelected.current = selectedId;
    const container = tree.current;
    const scroller = container?.closest(".ui-studio-rail-scroll");
    const first = reveal.find((id) => rows.has(id));
    if (!container || !scroller || first === undefined) return;
    const row = [
      ...container.querySelectorAll<HTMLElement>("[data-node-id]"),
    ].find((entry) => entry.dataset.nodeId === first);
    const face = row?.firstElementChild;
    if (!row || !face) return;
    const bounds = scroller.getBoundingClientRect();
    const item = face.getBoundingClientRect();
    const top = row.getBoundingClientRect().top;
    if (top < bounds.top) scroller.scrollTop += top - bounds.top;
    else if (item.bottom > bounds.bottom)
      scroller.scrollTop += item.bottom - bounds.bottom;
  }, [expanded, parents, reveal, rows, selectedId]);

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
});
