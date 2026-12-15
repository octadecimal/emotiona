import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
});
