import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import seeded from "../../../../crates/emotiona-contract/tests/fixtures/seeded-cap-v1.json";
import lines from "../../../../crates/emotiona-contract/tests/fixtures/lines-v1.json";
import { RoundPlayer } from "./player";
import { readPlayback } from "./source";

function seek(value: number) {
  fireEvent.change(screen.getByRole("slider", { name: "Round event" }), {
    target: { value },
  });
}

describe("RoundPlayer", () => {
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
});
