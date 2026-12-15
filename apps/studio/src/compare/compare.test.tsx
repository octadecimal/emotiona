import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import examples from "../../../../docs/solar-ridge/service/examples.json";
import { decodeRun, parseRunSpec, PAYOUTS } from "../targets/service";
import type { RunComparison } from "../targets/service";
import { bucketLabels } from "../targets/targets-sheet";
import type { WorkspaceRun } from "../workspace";
import { Compare } from "./compare";

const complete = examples.find(({ name }) => name === "complete");
if (!complete) throw new Error("Missing complete run fixture");
const spec = parseRunSpec(complete.request.body);
const result = decodeRun(complete.response.body, spec);
const crossModelRequest = () =>
  Promise.reject(new Error("Expected the v1 comparison."));

const gameId = "12345678-1234-4321-8abc-123456789abc";
const foreignGameId = "12345678-1234-4321-8abc-123456789abd";
function run(id: string): WorkspaceRun {
  return {
    id,
    gameId,
    spec,
    result,
    playback: {
      bucketIndices: result.drawBuckets,
      quotas: result.plan.quotas,
      payouts: PAYOUTS,
      bucketLabels,
      startingSeed: spec.seed,
      targetRtp: spec.rtpPercent,
    },
  };
}

describe("Compare baseline selection", () => {
  it.each(["foreign-source", "missing-source"])(
    "ignores %s and waits for a same-game choice",
    async (sourceRunId) => {
      const user = userEvent.setup();
      const active = { ...run("variant"), sourceRunId };
      const eligible = run("same-game");
      const foreign = { ...run("foreign-source"), gameId: foreignGameId };
      const request = vi.fn(() => new Promise<RunComparison>(() => {}));
      render(
        <Compare
          active={active}
          runs={[eligible, foreign, active]}
          request={request}
          crossModelRequest={crossModelRequest}
        />,
        { reactStrictMode: true },
      );
      const picker = screen.getByRole("combobox", { name: "Baseline run" });
      expect(picker).toHaveValue("");
      expect(within(picker).getAllByRole("option")).toHaveLength(2);
      expect(
        within(picker).queryByRole("option", { name: /Run 2/ }),
      ).toBeNull();
      expect(request).not.toHaveBeenCalled();
      await user.selectOptions(picker, eligible.id);
      await waitFor(() =>
        expect(request).toHaveBeenCalledExactlyOnceWith(
          { gameId, spec, swaps: [] },
          { gameId, spec, swaps: [] },
          { active: result, baseline: result },
          expect.any(AbortSignal),
        ),
      );
    },
  );

  it("automatically compares the eligible source once even when another run is more recent", async () => {
    const source = run("source");
    const active = { ...run("variant"), sourceRunId: source.id };
    const recent = run("newer");
    const request = vi.fn(() => new Promise<RunComparison>(() => {}));
    render(
      <Compare
        active={active}
        runs={[source, active, recent]}
        request={request}
        crossModelRequest={crossModelRequest}
      />,
      { reactStrictMode: true },
    );
    const picker = screen.getByRole("combobox", { name: "Baseline run" });
    expect(picker).toHaveValue(source.id);
    expect(
      within(picker).getByRole("option", {
        name: /Run 1.*Source run/,
        selected: true,
      }),
    ).toBeVisible();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  });

  it("aborts a superseded restore and retries a foreign reply without changing catalog ordinals", async () => {
    const user = userEvent.setup();
    const active = { ...run("variant"), sourceRunId: "missing" };
    const catalog = [
      { id: "missing", ordinal: 1, budget: null, swapCount: 0 },
      { id: "waiting", ordinal: 2, budget: 120, swapCount: 0 },
      { id: "choose", ordinal: 3, budget: spec.budget, swapCount: 0 },
      {
        id: "saved-symbol",
        ordinal: 4,
        budget: 200,
        swapCount: 0,
        symbol: true,
      },
      {
        id: active.id,
        ordinal: 5,
        budget: spec.budget,
        swapCount: 0,
        sourceRunId: "missing",
      },
    ] as const;
    const restore = vi
      .fn<(id: string, signal: AbortSignal) => Promise<WorkspaceRun | null>>()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ ...run("choose"), gameId: foreignGameId })
      .mockResolvedValueOnce(run("choose"));
    const request = vi.fn(() => new Promise<RunComparison>(() => {}));
    function WorkspaceCatalog() {
      const [runs, setRuns] = useState([active] as WorkspaceRun[]);
      return (
        <Compare
          active={active}
          runs={runs}
          catalog={catalog}
          request={request}
          crossModelRequest={crossModelRequest}
          loadRun={async (id, signal) => {
            const response = await restore(id, signal);
            if (response?.gameId === gameId) setRuns([active, response]);
            return response;
          }}
        />
      );
    }
    render(<WorkspaceCatalog />, { reactStrictMode: true });
    const picker = screen.getByRole("combobox", { name: "Baseline run" });
    expect(picker).toHaveValue("");
    expect(within(picker).queryByRole("option", { name: /Run 1/ })).toBeNull();
    expect(
      within(picker).getByRole("option", { name: /Run 4 · Symbols/ }),
    ).toHaveValue("saved-symbol");
    await user.selectOptions(picker, "waiting");
    await waitFor(() => expect(restore).toHaveBeenCalledTimes(1));
    await user.selectOptions(picker, "choose");
    expect(restore.mock.calls[0]?.[1].aborted).toBe(true);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This baseline run is unavailable.",
    );
    expect(request).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Retry restore" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(picker).toHaveValue("choose");
    expect(
      within(picker).getByRole("option", { name: /^Run 3 / }),
    ).toBeVisible();
    expect(
      screen.getByRole("region", { name: "Compare runs" }),
    ).toHaveTextContent("Run 5");
  });
});
