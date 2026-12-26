import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";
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
