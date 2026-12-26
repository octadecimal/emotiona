import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  groupsGame,
  groupsWorld,
  openStandIn,
  type StandInOptions,
} from "mechanaria-studio-editing/stand-in";
import type { Studio } from "mechanaria-studio-editing/studio";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Board, BoardLabel, opensBoard } from "./index.ts";

// The stand-in browser has neither. The lines are measured in the app's browser test.
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, "fonts", {
    value: Object.assign(new EventTarget(), { ready: Promise.resolve() }),
  });
});
afterEach(cleanup);

async function shown(options?: StandInOptions) {
  const { studio } = await openStandIn({
    document: groupsGame,
    world: groupsWorld,
    ...options,
  });
  render(
    <>
      <h1>
        <BoardLabel studio={studio} />
      </h1>
      <Board studio={studio} />
    </>,
  );
  return studio;
}

const tab = () => screen.getByRole("heading", { level: 1 });

function path(studio: Studio, title: string) {
  const node = studio.document
    .read()
    .reading.top.children.find((child) => child.title === title);
  if (!node) throw new Error(`No ${title}.`);
  return node.path;
}

const open = (studio: Studio, title: string) =>
  act(() => {
    studio.selection.open({ kind: "module", path: path(studio, title) });
  });

const rows = (name: string) =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((row) => row.textContent);

describe("the game on the board", () => {
  it("has a card for each group, which opens it", async () => {
    await shown();
    expect(tab()).toHaveTextContent(/^Board$/);
    expect(
      screen.getByRole("heading", { level: 2, name: "Stand-in" }),
    ).toBeVisible();
    expect(screen.getByText("top group")).toBeVisible();
    const cabinet = screen.getByRole("article", { name: "Cabinet" });
    expect(cabinet).toHaveTextContent("Drawer · Wheel points at not set");

    await userEvent.click(
      within(cabinet).getByRole("button", { name: "Open Cabinet" }),
    );

    expect(tab()).toHaveTextContent("Board · Cabinet");
    expect(
      screen.getByRole("heading", { level: 2, name: "Cabinet" }),
    ).toHaveFocus();
  });

  it("selects a module by its name", async () => {
    const studio = await shown();
    const name = screen.getByRole("button", { name: "Turner" });
    await userEvent.click(name);
    expect(studio.selection.read().selected).toEqual({
      kind: "module",
      path: path(studio, "Turner"),
    });
    expect(name).toHaveAttribute("aria-current", "true");
  });
});

describe("a group on the board", () => {
  it("says in each edge's row what is behind it", async () => {
    const studio = await shown();
    open(studio, "Cabinet");
    expect(rows("Triggers in")).toEqual([
      "celebrate()ends: celebrated. Answered by Celebrate.",
      "spin(speed)ends: spun. Goes to spin of Wheel.",
      "shut()ends: closed. Goes to shut of Drawer.",
      "lightwhole module. This is Lamp inside.",
    ]);
    expect(rows("Events out")).toEqual([
      "celebrated. Announced after Celebrate.",
      "clicked. Comes from tick of Wheel.",
      "spun. Comes from spun of Wheel.",
      "closed. Comes from closed of Drawer.",
    ]);
    expect(rows("Settings out")).toContain("TurnsWheel");
  });

  it("is read-only and keeps the lines from a reader", async () => {
    const studio = await shown();
    open(studio, "Cabinet");
    expect(screen.getByText(/The inside is read-only here\./)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Detach|Edit|Add/ }),
    ).toBeNull();
    expect(document.querySelector("svg.ui-group-face-lines")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("opens a group inside it, and leads back along the path", async () => {
    const studio = await shown();
    open(studio, "Cabinet");
    await userEvent.click(screen.getByRole("button", { name: "Open Drawer" }));
    expect(tab()).toHaveTextContent("Board · Drawer");
    const trail = screen.getByRole("navigation", { name: "Path" });
    expect(
      within(trail)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Stand-in", "Cabinet"]);

    await userEvent.click(
      within(trail).getByRole("button", { name: "Stand-in" }),
    );

    expect(tab()).toHaveTextContent(/^Board$/);
    expect(
      screen.getByRole("heading", { level: 2, name: "Stand-in" }),
    ).toHaveFocus();
  });

  it("marks a replaced orchestration and a linked library", async () => {
    const studio = await shown();
    open(studio, "Turner");
    expect(screen.getByText("sealed")).toBeVisible();
    expect(screen.getByText("library v1.0.0, pinned")).toBeVisible();
    expect(screen.getByText(/^Linked to the library\./)).toBeVisible();
    expect(
      screen.getByRole("article", { name: "Turn twice" }),
    ).toHaveTextContent("overridden");
    expect(
      screen.getByRole("article", { name: "Turn at the start" }),
    ).not.toHaveTextContent("overridden");
  });

  it("offers an orchestration only when a view can open it", async () => {
    const studio = await shown({
      canOpen: (target) => target.kind !== "orchestration",
    });
    open(studio, "Turner");
    expect(screen.queryByRole("button", { name: "Turn twice" })).toBeNull();
    cleanup();
    const other = await shown();
    open(other, "Turner");
    await userEvent.click(screen.getByRole("button", { name: "Turn twice" }));
    expect(other.selection.read().opened).toMatchObject({
      kind: "orchestration",
    });
    expect(tab()).toHaveTextContent("Board · Turner");
  });

  it("stays while something else is opened", async () => {
    const studio = await shown();
    open(studio, "Cabinet");
    act(() => {
      studio.selection.open({
        kind: "element",
        scene: "main",
        element: "lamp",
      });
    });
    expect(tab()).toHaveTextContent("Board · Cabinet");
  });
});

it("opens for the game and groups only", async () => {
  const { studio } = await openStandIn({
    document: groupsGame,
    world: groupsWorld,
  });
  const cabinet = path(studio, "Cabinet");
  expect(opensBoard({ kind: "game" }, studio)).toBe(true);
  expect(opensBoard({ kind: "module", path: cabinet }, studio)).toBe(true);
  expect(
    opensBoard({ kind: "module", path: `${cabinet}/children/lamp` }, studio),
  ).toBe(false);
  expect(opensBoard({ kind: "mode-map" }, studio)).toBe(false);
});
