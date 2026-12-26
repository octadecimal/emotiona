import "@testing-library/jest-dom/vitest";
import { act, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { openStandIn, standInGame } from "mechanaria-studio-editing/stand-in";
import { expect, it } from "vitest";
import { Modules, Scenes } from "./index.ts";

it("shows the game, sealed groups, modules, orchestrations, and engine systems", async () => {
  const { studio } = await openStandIn();
  const state = studio.document.read();
  const meter = state.reading.top.children[0];
  if (!meter) throw new Error("The stand-in needs its meter group.");
  const document = {
    ...studio.document,
    read: () => model,
  };
  const model = {
    ...state,
    reading: {
      ...state.reading,
      systems: [
        { name: "clock", about: "Time", triggers: {}, events: {}, reads: {} },
      ],
      top: {
        ...state.reading.top,
        children: [
          {
            ...meter,
            orchestrations: [
              {
                at: "frontend/children/meter/orchestrations/count",
                title: "Count",
              },
            ],
          },
          ...state.reading.top.children.slice(1),
        ],
      },
    },
  };
  render(<Modules studio={{ ...studio, document }} />);
  const user = userEvent.setup();
  expect(
    screen.getByRole("treeitem", { name: "Stand-in game", selected: true }),
  ).toBeVisible();

  const group = screen.getByRole("treeitem", { name: /^Meter v/ });
  await user.tab();
  await user.keyboard("{ArrowRight}");
  expect(group).toHaveFocus();
  await user.tab();
  await user.keyboard("{Enter}");
  expect(studio.selection.read().opened).toEqual({
    kind: "module",
    path: meter.path,
  });
  act(() => group.focus());
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("treeitem", { name: "Lamp" })).toBeVisible();
  await user.click(screen.getByText("Count", { exact: true }));
  expect(studio.selection.read().opened).toEqual({
    kind: "orchestration",
    at: "frontend/children/meter/orchestrations/count",
  });
  await user.click(screen.getByText("Orchestrations", { exact: true }));
  expect(studio.selection.read().opened).toEqual({ kind: "mode-map" });

  const systems = screen.getByRole("treeitem", {
    name: "Systems engine, always present",
  });
  act(() => systems.focus());
  await user.keyboard("{ArrowRight}{ArrowRight}{Enter}");
  expect(
    screen.getByRole("treeitem", { name: "clock", selected: true }),
  ).toHaveFocus();
});

it("shows a reference error on a folded group and on its module when expanded", async () => {
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      frontend: {
        ...standInGame.frontend,
        children: {
          ...standInGame.frontend.children,
          meter: {
            ...standInGame.frontend.children.meter,
            references: {
              ...standInGame.frontend.children.meter.references,
              "lamp.root": { scene: "main", element: "missing" },
            },
          },
        },
      },
    },
    canOpen: () => false,
  });
  render(<Modules studio={studio} />);
  const user = userEvent.setup();
  expect(
    screen.queryByRole("button", { name: "Open" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Orchestrations")).not.toBeInTheDocument();
  const group = screen.getByRole("treeitem", {
    name: /Meter v.*Has problems/,
    expanded: false,
  });
  act(() => group.focus());
  await user.keyboard("{ArrowRight}");
  expect(
    screen.getByRole("treeitem", { name: "Lamp Has problems" }),
  ).toBeVisible();
  expect(screen.getByRole("treeitem", { name: "Counter" })).toBeVisible();
});

it("reveals module links without shifting focus and marks controllers on element selection", async () => {
  const { studio } = await openStandIn();
  const user = userEvent.setup();
  render(
    <>
      <Modules studio={studio} />
      <Scenes studio={studio} />
    </>,
  );
  const modules = within(screen.getByRole("tree", { name: "Module graph" }));
  const scenes = within(screen.getByRole("tree", { name: "Scene graph" }));
  const meter = modules.getByRole("treeitem", { name: /^Meter v/ });
  const stage = scenes.getByRole("treeitem", { name: "main front" });

  act(() => stage.focus());
  await user.keyboard("{ArrowLeft}");
  expect(stage).toHaveAttribute("aria-expanded", "false");
  act(() => meter.focus());
  await user.keyboard("{ArrowRight}{ArrowRight}{Enter}");
  const lamp = modules.getByRole("treeitem", { name: "Lamp", selected: true });
  expect(lamp).toHaveFocus();
  const root = scenes.getByRole("treeitem", { name: "lamp root" });
  expect(root.firstElementChild).toHaveAttribute("data-linked", "name");
  expect(
    scenes.getByRole("treeitem", { name: "glow" }),
  ).toHaveAccessibleDescription("Part found by name");

  await user.click(scenes.getByText("glow"));
  expect(lamp.firstElementChild).toHaveAttribute("data-linked", "name");
  expect(meter.firstElementChild).toHaveAttribute("data-linked", "name");

  act(() => meter.focus());
  await user.keyboard("{ArrowRight}{ArrowDown}{Enter}");
  expect(
    scenes.getByRole("treeitem", { name: "spare value ↷" }).firstElementChild,
  ).toHaveAttribute("data-linked", "override");
});

it("picks from the tree and cancels with Escape, while fields and dialogs keep Escape", async () => {
  const { studio } = await openStandIn();
  const user = userEvent.setup();
  render(
    <>
      <button>Outside</button>
      <input aria-label="Text" />
      <div role="dialog" aria-label="Dialog">
        <button>Inside</button>
      </div>
      <Scenes studio={studio} />
    </>,
  );
  const start = () =>
    act(() =>
      studio.selection.startPick({
        at: { link: "frontend/children/meter", name: "lamp.root" },
        title: "Lamp › Root",
      }),
    );
  start();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Pick the element for Lamp › Root.",
  );
  const stage = screen.getByRole("treeitem", { name: "main front" });
  act(() => stage.focus());
  await user.keyboard("{Enter}{ArrowDown}");
  expect(studio.selection.read().pick).toBeDefined();
  expect(screen.getByRole("treeitem", { name: "lamp 1" })).toHaveFocus();
  await user.keyboard("{End}{Enter}");
  expect(studio.selection.read().pick).toBeUndefined();
  expect(studio.document.read().game.frontend.children.meter).toMatchObject({
    references: { "lamp.root": { scene: "main", element: "spare" } },
  });

  start();
  act(() => screen.getByRole("textbox").focus());
  await user.keyboard("{Escape}");
  act(() => screen.getByRole("button", { name: "Inside" }).focus());
  await user.keyboard("{Escape}");
  expect(screen.getByRole("status")).toBeVisible();
  act(() => screen.getByRole("button", { name: "Outside" }).focus());
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  start();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("keeps focus and folds when the preview changes depth or takes a scene off stage", async () => {
  const { studio, preview } = await openStandIn();
  const state = studio.document.read();
  const scenes = studio.scenes.read();
  const main = scenes.main;
  if (!main) throw new Error("The stand-in needs its main scene.");
  const reading = {
    ...state,
    game: {
      ...state.game,
      scenes: { ...state.game.scenes, back: { revision: "2", plays: [] } },
    },
  };
  const suppliedScenes = {
    ...scenes,
    back: { ...main, id: "back", revision: "2" },
  };
  render(
    <Scenes
      studio={{
        ...studio,
        document: { ...studio.document, read: () => reading },
        scenes: { ...studio.scenes, read: () => suppliedScenes },
      }}
    />,
  );
  const user = userEvent.setup();
  const back = screen.getByRole("treeitem", { name: "back" });
  expect(back).toHaveAccessibleDescription("Off stage");
  act(() => back.focus());
  await user.keyboard("{ArrowRight}");
  act(() => preview.set({ onStage: ["back", "main"], step: 1 }));
  expect(screen.getAllByRole("treeitem")[0]).toBe(back);
  expect(back).toHaveAccessibleName("back front");
  expect(back).toHaveFocus();
  expect(back).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("front to back · step 2")).toBeVisible();

  act(() => preview.set({ onStage: ["main"] }));
  expect(back).toHaveAccessibleDescription("Off stage");
  expect(back).toHaveFocus();
  expect(back).toHaveAttribute("aria-expanded", "true");
});
