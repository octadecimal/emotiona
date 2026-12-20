import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudioDraft } from "../model/draft";
import { decodeLinesDraft, resizeDraftDimensions } from "../model/lines-draft";
import * as scenarioClient from "./lines-scenario-client";
import { orchardLines } from "../model/lines-starter";
import { studioRegistry } from "../studio/production";
import { StudioShell } from "../studio/shell";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LinesScenario variable dimensions and active-cell payloads", () => {
  it("resizes painted columns automatically, sends null inactive cells, and passes dimensions to evaluateScenario", async () => {
    const evalSpy = vi
      .spyOn(scenarioClient, "evaluateScenario")
      .mockResolvedValue({
        total: 5_000_000n,
        trace: [],
        candidates: undefined,
      });

    const initial = resizeDraftDimensions(
      decodeLinesDraft(orchardLines),
      { reels: 5, rows: 5 },
      { heights: [3, 4, 5, 4, 3], inactive: [[2, 2]] },
    );
    const user = userEvent.setup();
    const draft = createStudioDraft(initial, decodeLinesDraft, "base");
    const source = studioRegistry.sources[0]!;
    render(
      <StudioShell
        available={["game", "targets", "optimize"]}
        draft={draft}
        registry={studioRegistry}
        source={source}
        modes={studioRegistry.modes(initial)}
        stage="game"
        visible
        onStage={() => undefined}
        exitButton={null}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Win rules" }));

    await waitFor(() => {
      expect(evalSpy).toHaveBeenCalled();
    });

    const [body, , dims] = evalSpy.mock.calls.at(-1)!;
    expect(dims).toEqual({ reels: 5, rows: 5 });
    const parsed = JSON.parse(body) as { columns: (string | null)[][] };
    expect(parsed.columns).toHaveLength(5);
    expect(parsed.columns.every((col) => col.length === 5)).toBe(true);
    expect(parsed.columns[0]?.[3]).toBeNull();
    expect(parsed.columns[0]?.[4]).toBeNull();
    expect(parsed.columns[2]?.[2]).toBeNull();
    expect(parsed.columns[2]?.[4]).not.toBeNull();

    // Resizing via preset to 6×4 updates grid, scenario payload, and minLineOptions (1..6).
    await user.click(screen.getByRole("button", { name: /Grid and layout/u }));
    const panel = screen.getByRole("region", { name: "Grid dimensions" });
    await user.click(within(panel).getByRole("button", { name: "6×4" }));

    await waitFor(() => {
      const lastCall = evalSpy.mock.calls.at(-1);
      expect(lastCall?.[2]).toEqual({ reels: 6, rows: 4 });
    });

    const [resizedBody] = evalSpy.mock.calls.at(-1)!;
    const resizedParsed = JSON.parse(resizedBody) as {
      columns: (string | null)[][];
    };
    expect(resizedParsed.columns).toHaveLength(6);
    expect(resizedParsed.columns.every((col) => col.length === 4)).toBe(true);

    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    await user.click(screen.getByRole("button", { name: /Line wins/u }));
    const minMatches = within(inspector).getByLabelText("Minimum matches");
    expect(
      within(minMatches)
        .getAllByRole("option")
        .map((opt) => opt.textContent),
    ).toEqual(["1", "2", "3", "4", "5", "6"]);
  });
});
