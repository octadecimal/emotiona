import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { resetPreferences, updatePreferences } from "../preferences/store";
import seeded from "../../../../../libs/emotiona/contract/tests/fixtures/seeded-cap-v1.json";
import lines from "../../../../../libs/emotiona/contract/tests/fixtures/lines-v1.json";
import { RoundPlayer } from "./player";
import { readPlayback } from "./source";

function seek(value: number) {
  fireEvent.change(screen.getByRole("slider", { name: "Round event" }), {
    target: { value },
  });
}

afterEach(() => {
  window.localStorage.clear();
  resetPreferences();
});

describe("RoundPlayer", () => {
  it("formats award deltas, running totals, and event options with display preferences", () => {
    render(
      <RoundPlayer
        playback={readPlayback({
          kind: "selected",
          protocol: "seeded-v1",
          round: seeded,
        })}
      />,
    );
    seek(10);
    expect(screen.getByLabelText("Award credited")).toHaveTextContent("200×");
    act(() => {
      updatePreferences({
        display: { unitMode: "currency", currency: "GBP", baseStake: 0.5 },
      });
    });
    expect(screen.getByLabelText("Award credited")).toHaveTextContent(
      "£100.00",
    );
    expect(screen.getByLabelText("Award requested")).toHaveTextContent(
      "£350.00",
    );
    expect(
      screen
        .getAllByRole("option")
        .some((option) => option.textContent?.includes("(+£100.00)")),
    ).toBe(true);
    act(() => {
      updatePreferences({
        display: { unitMode: "multiplier", precision: "high" },
      });
    });
    expect(screen.getByLabelText("Award credited")).toHaveTextContent(
      "200.0000×",
    );
  });

  it("seeks both ways and restarts the recorded cap trace", () => {
    render(
      <RoundPlayer
        playback={readPlayback({
          kind: "selected",
          protocol: "seeded-v1",
          round: seeded,
        })}
      />,
    );
    expect(screen.getByLabelText("Round total")).toHaveTextContent("0×");
    seek(11);
    expect(screen.getByLabelText("Round total")).toHaveTextContent("5000×");
    seek(10);
    expect(screen.getByLabelText("Award credited")).toHaveTextContent("200×");
    expect(screen.getByLabelText("Award requested")).toHaveTextContent("700×");
    seek(8);
    expect(screen.getByLabelText("Round total")).toHaveTextContent("4800×");
    seek(7);
    expect(screen.getByLabelText("Round total")).toHaveTextContent("0×");
    expect(
      within(screen.getByRole("table", { name: "Visible grid" })).getAllByRole(
        "cell",
      ),
    ).toHaveLength(15);
    expect(screen.getByLabelText("Accepted stops")).toHaveTextContent(
      "0, 1, 0, 2, 2",
    );
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(
      screen.queryByRole("table", { name: "Visible grid" }),
    ).not.toBeInTheDocument();
    seek(11);
    expect(screen.getByLabelText("Round total")).toHaveTextContent("5000×");
  });

  it("renders seeded credit positions when seeking and clears them on restart", () => {
    const source = {
      kind: "selected",
      protocol: "seeded-v1",
      round: seeded,
      recordedAwards: {
        "base-pay": {
          gridSequence: 7,
          positions: [
            [2, 1],
            [4, 0],
          ],
        },
      },
    } as const;
    render(<RoundPlayer playback={readPlayback(source)} />);
    const accepted = () =>
      screen.queryAllByRole("cell", { name: /accepted position/ });
    seek(8);
    expect(accepted().map((cell) => cell.getAttribute("aria-label"))).toEqual([
      "coral, accepted position",
      "blue, accepted position",
    ]);
    seek(7);
    expect(accepted()).toHaveLength(0);
    seek(8);
    expect(accepted()).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    expect(accepted()).toHaveLength(0);
    seek(8);
    expect(accepted()).toHaveLength(2);
  });

  it("lets the seek controls announce their own event and announces button steps once", () => {
    render(
      <RoundPlayer
        playback={readPlayback({
          kind: "selected",
          protocol: "seeded-v1",
          round: seeded,
        })}
      />,
    );
    seek(8);
    expect(screen.getByRole("slider")).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("base-pay"),
    );
    expect(
      screen.getByRole("heading", { name: /base-pay/ }),
    ).not.toHaveAttribute("aria-live");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("status")).toHaveTextContent("Feature entered");
    fireEvent.change(screen.getByRole("listbox"), { target: { value: "8" } });
    expect(screen.getByRole("listbox")).toHaveDisplayValue(/base-pay/);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("marks only the recorded positions for the selected Lines credit", () => {
    render(
      <RoundPlayer
        playback={readPlayback({
          kind: "natural",
          protocol: "lines-v1",
          round: lines.rounds[0],
        })}
      />,
    );
    seek(4);
    const grid = within(screen.getByRole("table", { name: "Visible grid" }));
    expect(
      grid.getAllByRole("cell", { name: "amber, accepted position" }),
    ).toHaveLength(3);
    expect(screen.getByLabelText("Award credited")).toHaveTextContent("0.75×");
    seek(3);
    expect(
      grid.getAllByRole("cell", { name: "amber, accepted position" }),
    ).toHaveLength(5);
  });

  it("projects scoped counters and forced reveals without keeping future state", () => {
    const base = seeded.events.slice(0, 8);
    const { modePath, delta, runningTotal } = seeded.events[7]!;
    const common = { modePath, delta, runningTotal };
    const feature = { ...common, modePath: ["base", "bonus"] };
    const counter = (
      id: string,
      scope: "round" | "feature",
      value: number,
    ) => ({
      kind: "variable-set",
      id,
      scope,
      previous: null,
      value: { type: "counter", value },
    });
    const events = [
      ...base,
      { ...common, payload: counter("round-count", "round", 3) },
      { ...feature, payload: { kind: "feature-entered" } },
      { ...feature, payload: counter("spins-left", "feature", 2) },
      { ...feature, payload: { kind: "feature-exited" } },
      { ...common, payload: { kind: "round-completed", reason: "finished" } },
    ].map((event, sequence) => ({ ...event, sequence }));
    render(
      <RoundPlayer
        playback={readPlayback({
          kind: "scenario",
          events,
          forcedGridSequences: [7],
        })}
      />,
    );
    seek(12);
    expect(screen.getByText("round-count")).toBeInTheDocument();
    expect(screen.queryByText("spins-left")).not.toBeInTheDocument();
    seek(11);
    expect(screen.getByLabelText("Mode")).toHaveTextContent("base › bonus");
    expect(screen.getByText("spins-left")).toBeInTheDocument();
    seek(10);
    expect(screen.getByText("spins-left")).toBeInTheDocument();
    expect(screen.getByText("Forced grid")).toBeInTheDocument();
    seek(6);
    expect(screen.queryByText("Forced grid")).not.toBeInTheDocument();
    expect(screen.queryByText("round-count")).not.toBeInTheDocument();
  });

  it("renders inactive layout masks distinctly from active empty cells and marks dense 7×7 grids", () => {
    const staggeredEvents = [
      {
        sequence: 0,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "round-started",
          dimensions: { reels: 3, rows: 3 },
        },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "grid-revealed",
          stops: [0, 0, 0],
          columns: [
            ["cherry", null, null],
            ["lemon", null, "bell"],
            ["diamond", "star", null],
          ],
        },
      },
      {
        sequence: 3,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "round-completed", reason: "finished" },
      },
    ];
    const staggeredPlayback = readPlayback({
      kind: "scenario",
      events: staggeredEvents,
      forcedGridSequences: [],
      layout: { heights: [2, 3, 2], inactive: [[1, 1]] },
    });

    const { rerender } = render(<RoundPlayer playback={staggeredPlayback} />);
    seek(2);
    const table = screen.getByRole("table", { name: "Visible grid" });
    expect(table).not.toHaveAttribute("data-dense");
    // [0,2], [1,1], [2,2] are inactive masked slots
    const inactive = within(table).getAllByRole("cell", {
      name: "Inactive cell",
    });
    expect(inactive).toHaveLength(3);
    for (const cell of inactive) {
      expect(cell).toHaveAttribute("data-inactive", "true");
      expect(cell).toHaveTextContent("");
    }
    // [0,1] is active but null -> rendered as active empty slot ("—")
    const empty = within(table).getAllByRole("cell", { name: "Empty cell" });
    expect(empty).toHaveLength(1);
    expect(empty[0]).toHaveAttribute("data-empty", "true");
    expect(empty[0]).toHaveTextContent("—");

    // Dense 7×7 grid wraps in scrollable container and sets data-dense
    const dense7x7Events = [
      {
        sequence: 0,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "round-started",
          dimensions: { reels: 7, rows: 7 },
        },
      },
      {
        sequence: 1,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "spin-started" },
      },
      {
        sequence: 2,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "grid-revealed",
          stops: [0, 0, 0, 0, 0, 0, 0],
          columns: Array.from({ length: 7 }, () =>
            Array.from({ length: 7 }, () => "cherry"),
          ),
        },
      },
      {
        sequence: 3,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "round-completed", reason: "finished" },
      },
    ];
    rerender(
      <RoundPlayer
        playback={readPlayback({
          kind: "scenario",
          events: dense7x7Events,
          forcedGridSequences: [],
        })}
      />,
    );
    seek(2);
    const denseTable = screen.getByRole("table", { name: "Visible grid" });
    expect(denseTable).toHaveAttribute("data-dense", "true");
    expect(denseTable.closest(".round-player-grid-wrap")).not.toBeNull();
    expect(within(denseTable).getAllByRole("cell")).toHaveLength(49);
  });

  it("displays alternate wager mode badge and return-on-cost for Buy Bonus rounds", () => {
    const buyBonusEvents = [
      {
        sequence: 0,
        modePath: ["base"],
        delta: "0",
        runningTotal: "0",
        payload: {
          kind: "round-started",
          dimensions: { reels: 5, rows: 3 },
          wagerMode: {
            kind: "buy-bonus",
            id: "buy-free-spins",
            cost: "100000000",
            featureModeId: "free-spins",
          },
        },
      },
      {
        sequence: 1,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "0",
        payload: { kind: "feature-entered" },
      },
      {
        sequence: 2,
        modePath: ["base", "free-spins"],
        delta: "145000000",
        runningTotal: "145000000",
        payload: {
          kind: "award-applied",
          id: "fs-win",
          requested: "145000000",
        },
      },
      {
        sequence: 3,
        modePath: ["base", "free-spins"],
        delta: "0",
        runningTotal: "145000000",
        payload: { kind: "feature-exited" },
      },
      {
        sequence: 4,
        modePath: ["base"],
        delta: "0",
        runningTotal: "145000000",
        payload: { kind: "round-completed", reason: "finished" },
      },
    ];
    render(
      <RoundPlayer
        playback={readPlayback({
          kind: "scenario",
          events: buyBonusEvents,
          forcedGridSequences: [],
        })}
      />,
    );
    expect(
      screen.getAllByText(/Buy Free Spins · 100×/u).length,
    ).toBeGreaterThan(0);
    const slider = screen.getByRole("slider", { name: "Round event" });
    fireEvent.change(slider, { target: { value: "4" } });
    expect(screen.getByText("1.45× cost")).toBeVisible();
  });
});
