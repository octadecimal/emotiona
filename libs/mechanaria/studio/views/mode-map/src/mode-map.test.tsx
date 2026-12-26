import { act, cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  openStandIn,
  standInGame,
  type StandInOptions,
} from "mechanaria-studio-editing/stand-in";
import { afterEach, describe, expect, it } from "vitest";
import { ModeMapLabel, ModeMapView } from "./index.ts";

afterEach(cleanup);

const runs = [{ block: "wait-for-time", ms: 1 }];

const answered = {
  ...standInGame,
  frontend: {
    ...standInGame.frontend,
    orchestrations: {
      ...standInGame.frontend.orchestrations,
      clear: {
        title: "Clear the marks",
        on: { round: "round-started" },
        phase: "before",
        do: runs,
      },
      begin: {
        title: "Begin",
        on: { round: "round-started" },
        do: runs,
      },
      gone: {
        title: "Hold while disconnected",
        on: { target: "network", event: "disconnected" },
        do: runs,
      },
    },
  },
};

const unanswered = {
  ...standInGame,
  frontend: { ...standInGame.frontend, orchestrations: {} },
};

async function open(options: StandInOptions = { document: answered }) {
  const stand = await openStandIn(options);
  render(
    <>
      <ModeMapLabel studio={stand.studio} />
      <ModeMapView studio={stand.studio} />
    </>,
  );
  return stand;
}

const row = (mode: string, name: string) => {
  const rows = within(screen.getByRole("region", { name: mode })).getAllByRole(
    "listitem",
  );
  const found = rows.find((one) =>
    one.querySelector(".mode-map-event")?.textContent?.startsWith(name),
  );
  if (!found) throw new Error(`No row ${name}.`);
  return found;
};

const current = () =>
  [...document.querySelectorAll("[aria-current]")].map(
    (one) =>
      one.getAttribute("aria-label") ??
      one.querySelector("h2, h3, .mode-map-event")?.textContent,
  );

describe("the mode map", () => {
  it("shows the four states, the mode and what answers each event", async () => {
    await open();
    const states = within(
      screen.getByRole("list", { name: "Lifecycle" }),
    ).getAllByRole("heading");
    expect(states.map((one) => one.textContent)).toEqual([
      "Loading",
      "Idle",
      "Waiting for the round",
      "Presenting",
    ]);
    const started = row("Base game", "round started");
    expect(started.textContent).toContain("before");
    expect(
      within(started)
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Clear the marks", "Begin"]);
    expect(row("Base game", "round completed").textContent).toContain(
      "Answered with nothing",
    );
    expect(screen.getByRole("heading", { name: "At any time" })).toBeDefined();
    expect(screen.getByText("network.disconnected")).toBeDefined();
    expect(screen.queryByText(/no answer/i)).toBeNull();
  });

  it("names each event as the Round view does", async () => {
    await open();
    expect(
      [...document.querySelectorAll(".mode-map-event")].map(
        (one) => one.textContent,
      ),
    ).toEqual(["round started", "round completed"]);
  });

  it("shows a missing answer as an error, also on the tab", async () => {
    await open({ document: unanswered });
    expect(row("Base game", "round started").textContent).toContain(
      "No orchestration",
    );
    expect(row("Base game", "round started").textContent).toContain(
      "The game cannot run until something answers it.",
    );
    expect(screen.getByText("(an event has no orchestration)")).toBeDefined();
  });

  it("opens an orchestration by key and marks the one that is open", async () => {
    const user = userEvent.setup();
    const { studio } = await open();
    const button = screen.getByRole("button", { name: "Begin" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(studio.selection.read().opened).toEqual({
      kind: "orchestration",
      at: "frontend/orchestrations/begin",
    });
    expect(button.getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(button);
  });

  it("is plain text where no view can open an orchestration", async () => {
    await open({ document: answered, canOpen: () => false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(row("Base game", "round started").textContent).toContain("Begin");
  });

  it("marks the state, the mode and the event from the preview's step", async () => {
    const { preview } = await open();
    expect(current()).toEqual(["Idle"]);
    act(() => preview.set({ lifecycle: "presenting", step: 0 }));
    expect(current()).toEqual(["Presenting"]);
    act(() => preview.set({ lifecycle: "presenting", step: 1 }));
    expect(current()).toEqual(["Presenting", "Base game", "round started"]);
    act(() => preview.set({ lifecycle: "idle", step: 2 }));
    expect(current()).toEqual(["Idle"]);
  });

  it("changes with the game", async () => {
    const { studio } = await open();
    act(() => {
      studio.document.run({
        command: "set-setting",
        at: { link: "frontend/children/button", name: "label" },
        value: "Go on",
      });
    });
    expect(row("Base game", "round started").textContent).toContain("Begin");
  });
});
