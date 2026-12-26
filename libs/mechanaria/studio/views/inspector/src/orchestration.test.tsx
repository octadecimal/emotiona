import "@testing-library/jest-dom/vitest";
import { act, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  openStandIn,
  orchestrationsGame,
  orchestrationsWorld,
} from "mechanaria-studio-editing/stand-in";
import { expect, it } from "vitest";
import { Inspector, opensInspector } from "./index.ts";

const everything = "frontend/orchestrations/everything";
const together = `${everything}/do/0/then/0/do/0/do/0`;

async function open() {
  const { studio } = await openStandIn({
    document: orchestrationsGame,
    world: orchestrationsWorld,
  });
  render(<Inspector studio={studio} />);
  const show = (kind: "orchestration" | "block", at: string) =>
    act(() => studio.selection.select({ kind, at }));
  return { studio, show };
}

const heading = (name: string) => screen.getByRole("heading", { name });
const field = (name: string) => screen.getByRole("textbox", { name });

it("describes an orchestration", async () => {
  const { show } = await open();
  expect(opensInspector({ kind: "block", at: everything })).toBe(true);
  show("orchestration", everything);
  expect(heading("Everything at once")).toBeVisible();
  expect(screen.getByText(/Runs on/).closest("p")).toHaveTextContent(
    "Runs on round started in Base game. 11 actions.",
  );
});

it.each([
  ["do/0", "If", { Condition: "shown.count > 0" }, {}],
  ["do/0/then/0", "First of", {}, {}],
  ["do/0/then/0/do/0", "For each", {}, { Each: "win", In: "claimed" }],
  ["do/0/then/0/do/0/do/0", "Together", {}, {}],
  [
    "do/0/then/0/do/0/do/0/do/0",
    "Call a trigger",
    {
      Trigger: "spin(speed, bet, word)",
      With: '2, $2.50, "Line win"',
      Then: "Wait for spun",
    },
    { Target: "drum" },
  ],
  ["do/0/then/0/do/0/do/0/do/1/do/1", "Wait for a time", { Time: "250" }, {}],
  ["do/0/then/0/do/1", "Wait for an event", {}, { Event: "drum.pressed" }],
  ["do/0/else/0", "In order", {}, {}],
  [
    "do/0/else/0/do/0",
    "Set a model value",
    { To: "claimed.count" },
    { Value: "shown.count" },
  ],
  ["do/0/else/0/do/1", "Run an orchestration", {}, {}],
] as const)("shows the block at %s", async (at, title, values, names) => {
  const { show } = await open();
  show("block", `${everything}/${at}`);
  expect(heading(title)).toBeVisible();
  expect(screen.getByText("In “Everything at once”.")).toBeVisible();
  for (const [label, value] of Object.entries(values)) {
    expect(field(label)).toHaveValue(value);
    expect(field(label)).toHaveAttribute("readonly");
  }
  for (const [label, name] of Object.entries(names)) {
    expect(screen.getByRole("group", { name: label })).toHaveTextContent(name);
  }
});

it("counts branches and opens what a run names", async () => {
  const { studio, show } = await open();
  show("block", together);
  expect(screen.getByText(/Runs 2 branches at once/)).toBeVisible();
  show("block", `${everything}/do/0/else/0/do/1`);
  await userEvent.click(
    screen.getByRole("button", { name: "Count once more" }),
  );
  expect(studio.selection.read().selected).toEqual({
    kind: "orchestration",
    at: "frontend/orchestrations/helper",
  });
  expect(heading("Count once more")).toBeVisible();
});

it("says when the selected block is gone", async () => {
  const { show } = await open();
  show("block", `${everything}/do/7`);
  expect(heading("This action is gone")).toBeVisible();
});
