import "@testing-library/jest-dom/vitest";
import { act, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { openStandIn, standInGame } from "mechanaria-studio-editing/stand-in";
import { expect, it } from "vitest";
import { Inspector, opensInspector } from "./index.ts";

const row = (label: string) => screen.getByText(label).parentElement;
const check = (title: string) => screen.getByText(title).parentElement;

it("shows the game when nothing is selected", async () => {
  const { studio } = await openStandIn();
  render(<Inspector studio={studio} />);
  expect(opensInspector({ kind: "game" })).toBe(true);
  expect(screen.getByRole("heading", { name: "Stand-in" })).toBeInTheDocument();
  expect(row("Modules")).toHaveTextContent("3 in 1 group");
  expect(row("Orchestrations")).toHaveTextContent("2");
  expect(row("Sound bank")).toHaveTextContent("3 sounds");
  expect(row("Math")).toHaveTextContent("1111111, pinned");
  expect(row("Scenes")).toHaveTextContent("Scenaria rev 1");
  expect(check("Events answered")).toHaveTextContent(
    "2 of 2 recorded events have an orchestration.",
  );
  expect(check("References")).toHaveTextContent(
    "Every reference points at a scene element.",
  );
  expect(check("Sounds")).toHaveTextContent("Every sound is used.");
  expect(check("Look")).toHaveTextContent(
    "Lamp draws in code. The rest comes from Scenaria.",
  );
  expect(screen.queryByRole("button", { name: "Show the error" })).toBeNull();
  // The top bar's error count selects the problems. The game stays in view.
  act(() => studio.selection.select({ kind: "problems" }));
  expect(screen.getByRole("heading", { name: "Stand-in" })).toBeInTheDocument();
});

it("shows what is wrong and leads to the list", async () => {
  const user = userEvent.setup();
  const { studio } = await openStandIn({
    document: {
      ...standInGame,
      sounds: {
        ...standInGame.sounds,
        coin: { title: "Coin shower", kind: "effect" },
        drum: { title: "Drum", kind: "effect" },
      },
      frontend: { ...standInGame.frontend, orchestrations: {} },
    },
  });
  act(() => {
    studio.document.run({
      command: "clear-reference",
      at: { link: "frontend/children/button", name: "root" },
    });
  });
  render(<Inspector studio={studio} />);
  const events = check("Events answered");
  if (!events) throw new Error("There is no row.");
  expect(events).toHaveTextContent("0 of 2 recorded events");
  expect(check("References")).toHaveTextContent("2 not set.");
  expect(check("Sounds")).toHaveTextContent(
    "Coin shower and Drum are not used.",
  );
  await user.click(
    within(events).getByRole("button", { name: "Show the error" }),
  );
  expect(studio.selection.read().opened).toEqual({ kind: "problems" });
});
