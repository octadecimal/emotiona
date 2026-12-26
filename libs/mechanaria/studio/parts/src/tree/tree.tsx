import { Button } from "@slotbench/ui/button";
import { useId, useRef, useState } from "react";
import type {
  ComponentPropsWithRef,
  CSSProperties,
  KeyboardEvent,
  ReactNode,
} from "react";
import { Icon } from "../icon/index.ts";
import type { IconName } from "../icon/index.ts";

export interface TreeNode {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly source?: "scene";
  readonly kind?: ReactNode;
  readonly badge?: ReactNode;
  readonly tag?: string;
  readonly count?: number;
  readonly countIcon?: IconName;
  readonly countLabel?: string;
  readonly trailing?: ReactNode;
  readonly emphasized?: boolean;
  readonly monospace?: boolean;
  readonly linked?: "name" | "override";
  readonly dimmed?: boolean;
  readonly picking?: boolean;
  readonly selectable?: false;
  readonly action?: { readonly label: string; readonly run: () => void };
  readonly children?: readonly TreeNode[];
}

export type TreeProps = Omit<
  ComponentPropsWithRef<"div">,
  "children" | "role" | "onSelect"
> & {
  readonly nodes: readonly TreeNode[];
  readonly selected?: string;
  readonly expanded: ReadonlySet<string>;
  readonly onSelect: (id: string) => void;
  readonly onExpand: (id: string, open: boolean) => void;
};

interface VisibleNode {
  readonly node: TreeNode;
  readonly parent?: string;
}

function ownsFocus(target: EventTarget, row: HTMLDivElement): boolean {
  return (
    target instanceof HTMLElement && target.closest('[role="treeitem"]') === row
  );
}

function visibleNodes(
  nodes: readonly TreeNode[],
  expanded: ReadonlySet<string>,
  parent?: string,
): VisibleNode[] {
  return nodes.flatMap((node) => [
    { node, ...(parent === undefined ? {} : { parent }) },
    ...(node.children && expanded.has(node.id)
      ? visibleNodes(node.children, expanded, node.id)
      : []),
  ]);
}

export function Tree({
  nodes,
  selected,
  expanded,
  onSelect,
  onExpand,
  className,
  ...props
}: TreeProps) {
  const treeId = useId();
  const [focused, setFocused] = useState<string>();
  const elements = useRef(new Map<string, HTMLDivElement>());
  const visible = visibleNodes(nodes, expanded);
  const tabStop =
    [focused, selected].find((id) =>
      visible.some(({ node }) => node.id === id),
    ) ?? visible[0]?.node.id;

  function focus(id: string | undefined) {
    if (id !== undefined) elements.current.get(id)?.focus();
  }

  function onKey(
    event: KeyboardEvent<HTMLDivElement>,
    node: TreeNode,
    open: boolean,
  ) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const fromRow = event.target === event.currentTarget;
    if (!ownsFocus(event.target, event.currentTarget)) return;
    const index = visible.findIndex((item) => item.node.id === node.id);
    switch (event.key) {
      case "ArrowUp":
        focus(visible[index - 1]?.node.id);
        break;
      case "ArrowDown":
        focus(visible[index + 1]?.node.id);
        break;
      case "Home":
        focus(visible[0]?.node.id);
        break;
      case "End":
        focus(visible.at(-1)?.node.id);
        break;
      case "ArrowRight":
        if (node.children?.length) {
          if (open) focus(node.children[0]?.id);
          else onExpand(node.id, true);
        }
        break;
      case "ArrowLeft":
        if (open) onExpand(node.id, false);
        else focus(visible[index]?.parent);
        break;
      case "Enter":
      case " ":
        if (!fromRow) return;
        onSelect(node.id);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  function rows(items: readonly TreeNode[], level: number): ReactNode {
    return items.map((node) => {
      const branch = Boolean(node.children?.length);
      const open = branch && expanded.has(node.id);
      const id = `${treeId}-${encodeURIComponent(node.id)}`;
      const depth: CSSProperties & { "--ui-tree-depth": number } = {
        "--ui-tree-depth": level - 1,
      };
      return (
        <div
          key={node.id}
          role="treeitem"
          className="ui-tree-item"
          data-node-id={node.id}
          aria-labelledby={[
            id,
            node.kind !== undefined && id + "-kind",
            node.badge && id + "-badge",
            id + "-end",
            node.trailing && id + "-trailing",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-level={level}
          aria-expanded={branch ? open : undefined}
          aria-selected={
            node.selectable === false ? undefined : node.id === selected
          }
          aria-description={
            [
              node.countLabel,
              node.dimmed && "Off stage",
              node.picking && "Available to pick",
            ]
              .filter(Boolean)
              .join(". ") || undefined
          }
          tabIndex={node.id === tabStop ? 0 : -1}
          ref={(element) => {
            if (element) {
              elements.current.set(node.id, element);
              return () => {
                elements.current.delete(node.id);
              };
            }
          }}
          onFocus={(event) => {
            if (ownsFocus(event.target, event.currentTarget))
              setFocused(node.id);
          }}
          onKeyDown={(event) => onKey(event, node, open)}
        >
          <div
            className="ui-tree-row"
            style={depth}
            data-linked={node.linked}
            data-dimmed={node.dimmed}
            data-picking={node.picking}
            onClick={() => {
              focus(node.id);
              onSelect(node.id);
            }}
          >
            <span
              className="ui-tree-toggle"
              aria-hidden="true"
              data-can-toggle={branch ? "" : undefined}
              onClick={
                branch
                  ? (event) => {
                      event.stopPropagation();
                      focus(node.id);
                      onExpand(node.id, !open);
                    }
                  : undefined
              }
            >
              {branch && <Icon name={open ? "chevD" : "chevR"} />}
            </span>
            {node.icon && <Icon name={node.icon} data-source={node.source} />}
            <span
              id={id}
              className="ui-tree-label"
              data-emphasized={node.emphasized}
              data-monospace={node.monospace}
            >
              {node.label}
            </span>
            {node.kind !== undefined && (
              <span id={id + "-kind"} className="ui-tree-kind">
                {node.kind}
              </span>
            )}
            {node.badge && <span id={id + "-badge"}>{node.badge}</span>}
            <span id={id + "-end"} className="ui-tree-end">
              {node.tag && <span className="ui-tree-tag">{node.tag}</span>}
              {node.countIcon && <Icon name={node.countIcon} />}
              {node.count}
            </span>
            {node.trailing && (
              <span id={id + "-trailing"} className="ui-tree-trailing">
                {node.trailing}
              </span>
            )}
            {node.action && (
              <Button
                type="button"
                size="small"
                tabIndex={node.id === tabStop ? 0 : -1}
                onClick={(event) => {
                  event.stopPropagation();
                  node.action?.run();
                }}
              >
                {node.action.label}
              </Button>
            )}
          </div>
          {open && node.children && (
            <div role="group">{rows(node.children, level + 1)}</div>
          )}
        </div>
      );
    });
  }

  return (
    <div
      {...props}
      role="tree"
      className={["ui-tree", className].filter(Boolean).join(" ")}
    >
      {rows(nodes, 1)}
    </div>
  );
}
