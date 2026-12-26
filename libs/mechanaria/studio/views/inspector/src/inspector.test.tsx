import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { openStudio } from "mechanaria-studio-editing/open-studio";
import {
  openStandIn,
  standInGame,
  standInMath,
  standInRound,
  standInScenes,
  standInWorld,
} from "mechanaria-studio-editing/stand-in";
import { createStore } from "mechanaria-studio-editing/store";
import { expect, it } from "vitest";
import { Inspector } from "./index.ts";

const meter = "frontend/children/meter/";
const lamp = meter + "/children/lamp/";

it("refuses an out-of-range value, groups a held arrow, and reverts", async () => {
  const { studio } = await openStandIn();
  studio.selection.select({ kind: "module", path: meter });
  render(<Inspector studio={studio} />);
  const brightness = screen.getByRole("spinbutton", { name: "Brightness" });
  expect(brightness).toHaveValue(3);
  fireEvent.change(brightness, { target: { value: "9" } });
  fireEvent.keyDown(brightness, { key: "Enter" });
  expect(brightness).toHaveValue(9);
  expect(brightness).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("alert")).toHaveTextContent(/The most is 5/);
  expect(studio.document.read().canUndo).toBe(false);
  fireEvent.blur(brightness);
  act(() => {
    studio.document.run({
      command: "set-setting",
      at: { link: "frontend/children/meter", name: "brightness" },
      value: 4,
    });
  });
  expect(brightness).toHaveValue(4);
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => studio.document.undo());
  fireEvent.change(brightness, { target: { value: "9" } });
  fireEvent.keyDown(brightness, { key: "Enter" });
  fireEvent.keyDown(brightness, { key: "Escape" });
  expect(brightness).toHaveValue(3);
  fireEvent.keyDown(brightness, { key: "ArrowUp" });
  fireEvent.keyDown(brightness, { key: "ArrowUp", repeat: true });
  fireEvent.keyUp(brightness, { key: "ArrowUp" });
  expect(brightness).toHaveValue(5);
  act(() => studio.document.undo());
  expect(brightness).toHaveValue(3);
  fireEvent.click(screen.getByRole("button", { name: "Revert Brightness" }));
  expect(brightness).toHaveValue(1);
  expect(brightness).toHaveFocus();
  fireEvent.change(brightness, { target: { value: "2" } });
  act(() => studio.document.undo());
  expect(brightness).toHaveValue(2);
  fireEvent.blur(brightness);
  fireEvent.keyDown(brightness, { key: "Escape" });
  expect(brightness).toHaveValue(2);
});

it("follows an element back to its module and applies a pick from outside the inspector", async () => {
  const user = userEvent.setup();
  const { studio } = await openStandIn();
  studio.selection.select({
    kind: "element",
    scene: "main",
    element: "lamp-glow",
  });
  render(<Inspector studio={studio} />);
  await user.click(screen.getByRole("button", { name: "Lamp" }));
  expect(screen.getByText("read-only, linked")).toBeVisible();
  expect(screen.getByRole("switch", { name: "Blinks" })).toBeDisabled();
  const parts = screen.getByRole("button", { name: "1 part" });
  expect(parts).toHaveAttribute("aria-expanded", "false");
  await user.click(parts);
  const pick = screen.getByRole("button", {
    name: "Point this part at another element for Glow",
  });
  pick.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("status")).toHaveTextContent("Lamp › Glow");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(pick).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.click(parts);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(parts).toHaveFocus();
  await user.click(parts);
  pick.focus();
  await user.keyboard("{Enter}");
  act(() =>
    studio.selection.select({
      kind: "element",
      scene: "main",
      element: "spare",
    }),
  );
  expect(studio.selection.read().selected).toEqual({
    kind: "module",
    path: lamp,
  });
  expect(screen.getByText("main › spare")).toBeVisible();
  await user.click(
    screen.getByRole("button", {
      name: /go back to finding it by name.*Glow/i,
    }),
  );
  expect(screen.getByText("by name", { exact: true })).toBeVisible();
});

it("renders and edits every setting type in a new module descriptor", async () => {
  const support = await openStandIn();
  const template = standInWorld.libraries.find(
    (library) => "descriptor" in library,
  );
  if (!template || !("descriptor" in template))
    throw new Error("Missing stand-in descriptor");
  support.storage.file = {
    ...standInGame,
    text: { en: { idle: "Idle" }, fr: { ready: "Prêt" } },
    frontend: {
      ...standInGame.frontend,
      children: {
        ...standInGame.frontend.children,
        example: { library: "inspector-example", version: "1.0.0" },
      },
    },
  };
  const opened = await openStudio({
    ...support,
    scenes: createStore(standInScenes),
    rounds: [standInRound],
    math: standInMath,
    world: {
      ...standInWorld,
      libraries: [
        ...standInWorld.libraries,
        {
          ...template,
          descriptor: {
            ...template.descriptor,
            name: "inspector-example",
            title: "Made-up module",
            fields: {
              speed: { type: "number", start: 0 },
              amount: { type: "number", start: 1 },
              words: { type: "text", start: "" },
            },
            references: {},
            settings: {
              number: {
                type: "number",
                title: "Duration",
                default: 2,
                unit: "ms",
                min: 0,
                max: 10,
              },
              money: { type: "money", title: "Bank", default: "100" },
              on: { type: "boolean", title: "Enabled", default: false },
              mode: {
                type: "choice",
                title: "Mode",
                default: "A",
                options: ["A", "B"],
              },
              text: { type: "text", title: "Caption", default: "Hello" },
              word: { type: "word", title: "Word", default: "idle" },
              field: {
                type: "field",
                title: "Model field",
                default: "speed",
                of: "number",
              },
            },
          },
        },
      ],
    },
    canOpen: () => true,
  });
  if (!opened.ok) throw new Error("The made-up game did not open");
  const { value: studio } = opened;
  const path = "frontend/children/example/";
  studio.selection.select({ kind: "module", path });
  render(<Inspector studio={studio} />);
  expect(screen.getByRole("heading", { name: "Made-up module" })).toBeVisible();
  const edit = (role: string, name: string, value: string) => {
    const field = screen.getByRole(role, { name });
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  edit("spinbutton", "Duration", "6");
  const bank = screen.getByRole("textbox", { name: "Bank" });
  fireEvent.change(bank, { target: { value: "05" } });
  expect(bank).toHaveAccessibleDescription("minor units");
  fireEvent.blur(bank);
  expect(bank).toHaveAttribute("aria-invalid", "true");
  edit("textbox", "Bank", "90071992547409930");
  expect(screen.getByTitle("$900,719,925,474,099.30")).toBeVisible();
  fireEvent.click(screen.getByRole("switch", { name: "Enabled" }));
  edit("combobox", "Mode", "B");
  edit("textbox", "Caption", "Bye");
  edit("combobox", "Word", "ready");
  edit("combobox", "Model field", "amount");
  expect(screen.queryByRole("option", { name: "words" })).toBeNull();
  expect(
    studio.document
      .read()
      .reading.top.children.find((node) => node.path === path)
      ?.settings.map(({ value, changed }) => [value, changed]),
  ).toEqual([
    [6, true],
    ["90071992547409930", true],
    [true, true],
    ["B", true],
    ["Bye", true],
    ["ready", true],
    ["amount", true],
  ]);
});

it("applies pointer steps as one undo gesture and rounds decimal arrow steps", async () => {
  const { studio } = await openStandIn();
  studio.selection.select({ kind: "module", path: meter });
  render(<Inspector studio={studio} />);
  const field = screen.getByRole("spinbutton", { name: "Brightness" });
  fireEvent.pointerDown(field, { button: 0 });
  fireEvent.input(field, { target: { value: "4" } });
  fireEvent.pointerUp(field);
  fireEvent.input(field, { target: { value: "5" } });
  expect(screen.getByText(/Setting “Brightness”: 5/)).toBeVisible();
  fireEvent.pointerUp(field);
  act(() => studio.document.undo());
  expect(field).toHaveValue(3);
  fireEvent.change(field, { target: { value: "1.2" } });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(field).toHaveValue(0.2);
});

it("shows group overrides and lets a module revert its sound and clear its root", async () => {
  const user = userEvent.setup();
  const { studio } = await openStandIn();
  studio.selection.select({ kind: "module", path: meter });
  render(<Inspector studio={studio} />);
  expect(screen.getByText(/Setting “Brightness”: 3/)).toBeVisible();
  expect(screen.getByText("3 scene references set")).toBeVisible();
  expect(screen.getByText("1 sound reference set")).toBeVisible();
  act(() =>
    studio.selection.select({
      kind: "module",
      path: meter + "/children/counter/",
    }),
  );
  expect(
    screen.getByRole("textbox", { name: "Starts at" }),
  ).toHaveAccessibleDescription(/\$0\.00/);
  await user.click(screen.getByRole("button", { name: "1 sound" }));
  const sound = screen.getByRole("combobox", { name: "Tick" });
  expect(sound).toHaveValue("tick");
  expect(screen.queryByRole("option", { name: "Not set" })).toBeNull();
  await user.selectOptions(sound, "ping");
  expect(sound).toHaveValue("ping");
  await user.click(screen.getByRole("button", { name: "Revert Tick" }));
  expect(sound).toHaveValue("tick");
  await user.click(screen.getByRole("button", { name: "Clear root" }));
  expect(screen.getByText("Not set", { exact: true })).toBeVisible();
});

it("retains the IDs and notes of references whose targets were deleted", async () => {
  const user = userEvent.setup();
  const source = standInGame.frontend.children.meter;
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      frontend: {
        ...standInGame.frontend,
        children: {
          meter: {
            ...source,
            references: {
              ...source.references,
              "lamp.root": {
                scene: "main",
                element: "deleted-root",
                note: "Root annotation",
              },
              "lamp.glow": {
                scene: "main",
                element: "deleted-glow",
                note: "Glow annotation",
              },
            },
          },
        },
      },
    },
  });
  studio.selection.select({ kind: "module", path: lamp });
  render(<Inspector studio={studio} />);
  expect(
    screen.getByTitle(/main › deleted-root · Not found · Root annotation/),
  ).toBeVisible();
  expect(screen.getByText("1 not found")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "1 part" }));
  expect(
    screen.getAllByTitle(/main › deleted-glow · Not found · Glow annotation/)
      .length,
  ).toBeGreaterThan(0);
  expect(screen.getByText("Glow annotation", { exact: true })).toBeVisible();
});

it("lists a written setting once across aliases and keeps overrides on the outer group", async () => {
  const support = await openStandIn();
  const template = standInWorld.libraries.find((library) => "group" in library);
  if (!template || !("group" in template))
    throw new Error("Missing stand-in group");
  support.storage.file = {
    ...standInGame,
    frontend: {
      ...standInGame.frontend,
      children: {
        outer: {
          library: "inspector-outer",
          version: "1.0.0",
          settings: { first: 4 },
          references: {
            "inner.lamp.root": { scene: "main", element: "lamp" },
          },
        },
      },
    },
  };
  const opened = await openStudio({
    ...support,
    scenes: createStore(standInScenes),
    rounds: [standInRound],
    math: standInMath,
    world: {
      ...standInWorld,
      libraries: [
        ...standInWorld.libraries,
        {
          group: {
            ...template.group,
            name: "inspector-outer",
            title: "Outer",
            children: {
              inner: {
                library: "stand-in-meter",
                version: "1.0.0",
                settings: {},
                references: {},
                orchestrations: {},
              },
            },
            exposes: {
              ...template.group.exposes,
              settings: {
                first: { child: "inner", setting: "brightness" },
                second: { child: "inner", setting: "brightness" },
              },
            },
          },
        },
      ],
    },
    canOpen: () => true,
  });
  if (!opened.ok) throw new Error("The nested stand-in group did not open");
  const { value: studio } = opened;
  const outer = "frontend/children/outer/";
  studio.selection.select({ kind: "module", path: outer });
  render(<Inspector studio={studio} />);
  expect(screen.getAllByText(/Setting “Brightness”: 4/)).toHaveLength(1);
  expect(screen.getByText("1 scene reference set")).toBeVisible();
  act(() =>
    studio.selection.select({
      kind: "module",
      path: outer + "/children/inner/",
    }),
  );
  expect(screen.queryByText("Overrides in this game")).toBeNull();
});

it("drops a refused draft after an external edit and keeps a refusal after its own step", async () => {
  const user = userEvent.setup();
  const { studio } = await openStandIn();
  studio.selection.select({ kind: "module", path: meter });
  render(<Inspector studio={studio} />);
  const field = screen.getByRole("spinbutton", { name: "Brightness" });
  await user.click(field);
  fireEvent.change(field, { target: { value: "9" } });
  await user.keyboard("{Enter}");
  act(() => {
    studio.document.run({
      command: "set-setting",
      at: { link: "frontend/children/meter", name: "brightness" },
      value: 4,
    });
  });
  expect(field).toHaveValue(9);
  await user.tab();
  expect(field).toHaveValue(4);
  expect(screen.queryByRole("alert")).toBeNull();

  await user.click(field);
  await user.keyboard("{ArrowUp}");
  expect(field).toHaveValue(5);
  fireEvent.change(field, { target: { value: "9" } });
  await user.tab();
  expect(field).toHaveValue(9);
  expect(screen.getByRole("alert")).toHaveTextContent(/The most is 5/);
});

it("keeps a refused draft after reverting the same field", async () => {
  const user = userEvent.setup();
  const { studio } = await openStandIn();
  studio.selection.select({ kind: "module", path: meter });
  render(<Inspector studio={studio} />);
  const field = screen.getByRole("spinbutton", { name: "Brightness" });
  await user.click(screen.getByRole("button", { name: "Revert Brightness" }));
  expect(field).toHaveValue(1);
  expect(field).toHaveFocus();
  fireEvent.change(field, { target: { value: "9" } });
  await user.tab();
  expect(field).toHaveValue(9);
  expect(screen.getByRole("alert")).toHaveTextContent(/The most is 5/);
});
