import { describe, expect, it } from "vitest";
import seeded from "../../../../crates/emotiona-contract/tests/fixtures/seeded-cap-v1.json";
import lines from "../../../../crates/emotiona-contract/tests/fixtures/lines-v1.json";
import { readPlayback } from "./source";

const selected = {
  kind: "selected",
  protocol: "seeded-v1",
  round: seeded,
} as const;

describe("round playback sources", () => {
  it("preserves the event ledger and the capped award exactly", () => {
    expect(() => readPlayback(selected)).not.toThrow();
    const playback = readPlayback(selected);
    expect(playback.events.map(({ runningTotal }) => runningTotal)).toEqual([
      0n,
      0n,
      0n,
      0n,
      0n,
      0n,
      0n,
      0n,
      4_800_000_000n,
      4_800_000_000n,
      5_000_000_000n,
      5_000_000_000n,
    ]);
    expect(playback.events[10]).toMatchObject({
      delta: 200_000_000n,
      payload: { kind: "award-applied", requested: 700_000_000n },
    });
  });

  it("rejects a missing start, draw, credit or completion", () => {
    for (const missing of [0, 3, 8, 11]) {
      const round = {
        ...seeded,
        events: seeded.events.filter((event) => event.sequence !== missing),
      };
      expect(() => readPlayback({ ...selected, round })).toThrow(
        /events|sequence/i,
      );
    }
  });

  it("preserves recorded Lines positions and awards independently of the paytable", () => {
    const playback = readPlayback({
      kind: "weighted",
      protocol: "lines-v1",
      round: lines.rounds[0],
    });
    expect(playback.events[2]?.payload).toMatchObject({
      kind: "wins-evaluated",
      wins: [
        {
          positions: [
            [0, 0],
            [1, 0],
            [2, 0],
            [3, 0],
            [4, 0],
          ],
        },
        {
          positions: [
            [0, 2],
            [1, 2],
            [2, 2],
          ],
        },
      ],
    });
    expect(playback.events.at(-1)?.runningTotal).toBe(2_750_000n);
  });
});
