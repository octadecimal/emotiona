import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateScenario } from "./lines-scenario-client";

describe("lines-scenario-client variable grid dimensions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates scenario candidates and positions against custom grid dimensions", async () => {
    const payload = {
      kind: "manual-scenario",
      total: "4000000",
      trace: [],
      candidates: [
        {
          id: "win-1",
          ruleId: "rule-1",
          lineId: "top",
          symbolId: "cherry",
          positions: [
            [0, 3],
            [1, 3],
            [2, 3],
            [3, 3],
            [4, 3],
            [5, 3],
          ],
          base: "4000000",
          bonuses: [],
          multiplier: "1",
          amount: "4000000",
          disposition: "accepted",
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(payload))),
    );

    // Default 5x3 rejects position [5, 3]
    await expect(
      evaluateScenario("{}", new AbortController().signal),
    ).rejects.toThrow(/position/iu);

    // 6x4 accepts all 6 positions on row 3
    const result = await evaluateScenario("{}", new AbortController().signal, {
      reels: 6,
      rows: 4,
    });
    expect(result.total).toBe(4_000_000n);
    expect(result.candidates?.[0]?.positions).toHaveLength(6);
  });
});
