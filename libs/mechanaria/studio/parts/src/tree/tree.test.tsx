import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { Tree, type TreeNode } from "./tree.tsx";

const nodes: readonly TreeNode[] = [
  { id: "game", label: "Game", children: [{ id: "reels", label: "Reels" }] },
  { id: "sky", label: "Sky" },
];

function Harness() {
  const [selected, setSelected] = useState("game");
  const [expanded, setExpanded] = useState(false);
  return (
    <Tree
      aria-label="Modules"
      nodes={nodes}
      selected={selected}
      onSelect={setSelected}
      expanded={new Set(expanded ? ["game"] : [])}
      onExpand={(_, open) => setExpanded(open)}
    />
  );
}

it("moves focus, expands and collapses branches, and selects using the keyboard", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const game = screen.getByRole("treeitem", {
    name: "Game",
    expanded: false,
    selected: true,
  });
  const sky = screen.getByRole("treeitem", { name: "Sky" });
  expect(game.getAttribute("aria-level")).toBe("1");
  expect(sky.getAttribute("aria-expanded")).toBeNull();
  expect(
    screen.getAllByRole("treeitem").filter((item) => item.tabIndex === 0),
  ).toEqual([game]);

  await user.tab();
  expect(document.activeElement).toBe(game);
  await user.keyboard("{ArrowRight}{ArrowRight}");
  const reels = screen.getByRole("treeitem", {
    name: "Reels",

    selected: false,
  });
  expect(document.activeElement).toBe(reels);
  expect(reels.getAttribute("aria-level")).toBe("2");
  await user.keyboard("{Enter}");
  expect(screen.getByRole("treeitem", { name: "Reels", selected: true })).toBe(
    reels,
  );
  await user.keyboard("{ArrowDown}{ArrowUp}");
  expect(document.activeElement).toBe(reels);
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(sky);
  await user.keyboard("{Home}");
  expect(document.activeElement).toBe(game);
  await user.keyboard("{ArrowDown}{ArrowLeft}");
  expect(document.activeElement).toBe(game);
  await user.keyboard("{ArrowLeft}");
  expect(screen.queryByRole("treeitem", { name: "Reels" })).toBeNull();
  expect(screen.getByRole("treeitem", { name: "Game", expanded: false })).toBe(
    game,
  );
});

it("keeps the current action reachable and names rows from their content", async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  const select = vi.fn();
  const expand = vi.fn();
  const branch: TreeNode = {
    id: "group",
    label: "Group",
    kind: "front",
    badge: <span>v1.2.0</span>,
    count: 3,
    countLabel: "3 links",
    trailing: <span role="img" aria-label="warning" />,
    action: { label: "Open", run: open },
    children: [{ id: "reels", label: "Reels" }],
  };
  const another: TreeNode = {
    id: "sky",
    label: "Sky",
    action: { label: "Open sky", run: open },
  };
  const tree = (
    openBranch: boolean,
    items: readonly TreeNode[] = [branch, another],
  ) => (
    <Tree
      nodes={items}
      selected="group"
      expanded={new Set(openBranch ? ["group"] : [])}
      onSelect={select}
      onExpand={expand}
    />
  );
  const { rerender } = render(tree(true));
  const group = screen.getByRole("treeitem", {
    name: "Group front v1.2.0 3 warning",
  });
  const action = screen.getByRole("button", { name: "Open" });
  const sky = screen.getByRole("treeitem", { name: "Sky" });
  const reels = screen.getByRole("treeitem", { name: "Reels" });
  expect(screen.getByRole("button", { name: "Open sky" }).tabIndex).toBe(-1);
  expect(group.getAttribute("data-node-id")).toBe("group");
  expect(group.getAttribute("aria-description")).toBe("3 links");

  await user.tab();
  await user.keyboard(
    "{ArrowUp}{Control>}{ArrowDown}{/Control}{Alt>}{ArrowDown}{/Alt}{Meta>}{ArrowDown}{/Meta}",
  );
  expect(document.activeElement).toBe(group);
  await user.tab();
  expect(document.activeElement).toBe(action);
  await user.keyboard("{Enter}");
  expect(open).toHaveBeenCalledOnce();
  expect(select).not.toHaveBeenCalled();
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(reels);
  rerender(tree(false));
  expect(group.tabIndex).toBe(0);
  await user.tab();
  expect(document.activeElement).toBe(group);
  await user.keyboard("{End}{ArrowDown}");
  expect(document.activeElement).toBe(sky);
  rerender(tree(false, [branch]));
  expect(group.tabIndex).toBe(0);
  const arrow = group.querySelector(".ui-tree-toggle");
  if (!(arrow instanceof HTMLElement))
    throw new Error("Missing expansion arrow");
  await user.click(arrow);
  expect(expand).toHaveBeenCalledWith("group", true);
  expect(select).not.toHaveBeenCalled();
});

it("moves the tab stop to a row whose action is clicked", async () => {
  const user = userEvent.setup();
  render(
    <Tree
      nodes={[
        {
          id: "first",
          label: "First",
          children: [
            {
              id: "second",
              label: "Second",
              action: { label: "Open", run: vi.fn() },
            },
          ],
        },
      ]}
      selected="first"
      expanded={new Set(["first"])}
      onSelect={vi.fn()}
      onExpand={vi.fn()}
    />,
  );
  const first = screen.getByRole("treeitem", { name: "First" });
  const second = screen.getByRole("treeitem", { name: "Second" });
  const action = screen.getByRole("button", { name: "Open" });
  await user.tab();
  expect(document.activeElement).toBe(first);
  await user.click(action);
  expect(document.activeElement).toBe(action);
  expect(second.tabIndex).toBe(0);
  expect(action.tabIndex).toBe(0);
  expect(first.tabIndex).toBe(-1);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(second);
});
