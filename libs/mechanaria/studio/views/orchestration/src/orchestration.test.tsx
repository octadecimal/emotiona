import "@testing-library/jest-dom/vitest";
import { act, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  openStandIn,
  orchestrationsGame,
  orchestrationsWorld,
} from "mechanaria-studio-editing/stand-in";
import { expect, it } from "vitest";
import { Orchestration, opensOrchestration } from "./index.ts";

const top = "frontend/orchestrations/";

async function open(at?: string) {
  const { studio } = await openStandIn({
    document: orchestrationsGame,
    world: orchestrationsWorld,
    canOpen: opensOrchestration,
  });
  if (at !== undefined) {
    studio.selection.open({ kind: "orchestration", at: top + at });
  }
  render(<Orchestration studio={studio} />);
  return studio;
}

const row = (name: string) => screen.getByRole("button", { name });

it("asks for an orchestration until one is opened", async () => {
  await open();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Open an orchestration to see its blocks.",
  );
});

it("shows every kind of block, nested by branch, with what starts it", async () => {
  await open("everything");
  expect(
    screen.getByRole("heading", { name: "Everything at once" }),
  ).toBeVisible();
  for (const text of ["Base game", "before phase", "claims round-completed"]) {
    expect(screen.getByText(text)).toBeVisible();
  }
  expect(screen.getAllByText("on round-started")).toHaveLength(2);
  for (const name of [
    "if shown.count > 0",
    "first of, the first to finish wins, the rest are cancelled",
    "for each win in claimed",
    "together, go on when all have finished",
    'call drum.spin(2, $2.50, "Line win"), wait for spun',
    "call show.clear(), continue",
    "wait 250 ms",
    "wait for drum.pressed",
    "in order, one after another",
    "set shown.count to claimed.count",
    "run Count once more",
  ]) {
    expect(row(name)).toBeVisible();
  }
  // Four deep: the call sits in if, first of, for each and together.
  let inside: HTMLElement = row(
    'call drum.spin(2, $2.50, "Line win"), wait for spun',
  );
  const around: string[] = [];
  for (;;) {
    const item = inside.closest("li")?.parentElement?.closest("li");
    if (!item) break;
    inside = item;
    around.push(
      within(item).getAllByRole("button")[0]?.getAttribute("aria-label") ?? "",
    );
  }
  expect(around.map((name) => name.split(/[ ,]/)[0])).toEqual([
    "together",
    "for",
    "first",
    "if",
  ]);
  expect(screen.getByRole("list", { name: "then" })).toBeVisible();
  expect(screen.getByRole("list", { name: "else" })).toBeVisible();
});

it("selects a block and keeps the orchestration when others are selected", async () => {
  const studio = await open("everything");
  await userEvent.click(row("wait 250 ms"));
  expect(studio.selection.read().selected).toEqual({
    kind: "block",
    at: `${top}everything/do/0/then/0/do/0/do/0/do/1/do/1`,
  });
  expect(row("wait 250 ms")).toHaveAttribute("aria-current", "true");
  act(() => studio.selection.select({ kind: "game" }));
  expect(row("wait 250 ms")).not.toHaveAttribute("aria-current");
});

it("opens what a run block names and moves the focus there", async () => {
  const studio = await open("everything");
  await userEvent.click(row("Open Count once more"));
  const heading = screen.getByRole("heading", { name: "Count once more" });
  expect(heading).toHaveFocus();
  expect(studio.selection.read().selected).toEqual({
    kind: "orchestration",
    at: top + "helper",
  });
  expect(screen.getByText("when another orchestration runs it")).toBeVisible();
});

it("shows one that answers with nothing, and a group's own", async () => {
  const studio = await open("drawn");
  expect(screen.getByText("answers with nothing")).toBeVisible();
  expect(
    screen.getByText("No actions. The event is answered and nothing happens."),
  ).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  act(() =>
    studio.selection.open({
      kind: "orchestration",
      at: "frontend/children/show/orchestrations/settle",
    }),
  );
  expect(screen.getByText("inside Show")).toBeVisible();
  expect(screen.getByText("overridden")).toBeVisible();
  act(() =>
    studio.selection.open({
      kind: "orchestration",
      at: "frontend/children/show/orchestrations/clearAll",
    }),
  );
  expect(screen.getAllByText("on clear()")).not.toHaveLength(0);
});

it("says when the orchestration is gone", async () => {
  await open("missing");
  expect(screen.getByRole("status")).toHaveTextContent(
    "That orchestration is no longer in the game.",
  );
});
