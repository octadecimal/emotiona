import { describe, expect, it } from "vitest";
import seeded from "../../../../../libs/emotiona/contract/tests/fixtures/seeded-cap-v1.json";
import lines from "../../../../../libs/emotiona/contract/tests/fixtures/lines-v1.json";
import { readSeededEvents } from "../round-contract/seeded";
import { projectFrame } from "./frame";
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

  it("keeps wide credits and rejects a different execution policy at the same snapshot", () => {
    const award = (1n << 64n) - 1n;
    const total = award * 2n;
    const cap = BigInt(seeded.rules.cap);
    const policy = { version: 1, kind: "natural-limit" } as const;
    const expectedExecution = { cap, stepLimit: 12, policy };
    const events = seeded.events.slice(0, 11).map((event, index) => {
      const payout = index >= 10 ? total : index >= 8 ? award : 0n;
      return {
        ...event,
        runningTotal: payout.toString(),
        ...(event.payload.kind === "award-applied" && {
          delta: award.toString(),
          payload: { ...event.payload, requested: award.toString() },
        }),
      };
    });
    const round = {
      ...seeded,
      rules: { ...seeded.rules, stepLimit: 12 },
      total: total.toString(),
      events: [
        ...events,
        {
          ...seeded.events[11],
          sequence: 11,
          runningTotal: total.toString(),
          payload: { kind: "feature-exited" },
        },
        {
          ...seeded.events[11],
          sequence: 12,
          modePath: ["base"],
          runningTotal: total.toString(),
          payload: { kind: "round-completed", reason: "finished" },
        },
      ],
      maximumReturn: {
        policy,
        rawAward: total.toString(),
        creditedAward: total.toString(),
        poolEligible: true,
      },
    };
    const playback = readPlayback({ ...selected, round, expectedExecution });
    expect(playback.events.at(-1)?.runningTotal).toBe(total);
    expect(playback.maximumReturn?.creditedAward).toBe(total);
    const { maximumReturn: discarded, ...withoutPolicy } = round;
    expect(discarded.policy.kind).toBe("natural-limit");
    const swapped = {
      ...round,
      maximumReturn: {
        ...round.maximumReturn,
        policy: { ...policy, kind: "pool-exclusion" },
        poolEligible: false,
      },
    };
    for (const tampered of [
      withoutPolicy,
      swapped,
      { ...round, rules: { ...round.rules, cap: (cap + 1n).toString() } },
    ]) {
      expect(() =>
        readPlayback({ ...selected, round: tampered, expectedExecution }),
      ).toThrow(/requested maximum return policy/u);
    }
    expect(() =>
      readPlayback({
        ...selected,
        round,
        expectedExecution: { ...expectedExecution, policy: undefined },
      }),
    ).toThrow(/requested maximum return policy/u);
  });

  it("requires versioned evidence for zero additional credit after the cap", () => {
    const round = {
      ...seeded,
      rules: { ...seeded.rules, stepLimit: 13 },
      maximumReturn: {
        policy: { version: 1, kind: "capped-continuation" },
        rawAward: "6200000000",
        creditedAward: "5000000000",
        poolEligible: true,
      },
      events: [
        ...seeded.events.slice(0, -1),
        {
          ...seeded.events[10],
          sequence: 11,
          delta: "0",
          payload: {
            kind: "award-applied",
            id: "later-pay",
            requested: "700000000",
          },
        },
        {
          ...seeded.events[11],
          sequence: 12,
          payload: { kind: "feature-exited" },
        },
        {
          ...seeded.events[11],
          sequence: 13,
          modePath: ["base"],
          payload: { kind: "round-completed", reason: "finished" },
        },
      ],
    };
    expect(readPlayback({ ...selected, round })).toMatchObject({
      maximumReturn: {
        creditedAward: 5_000_000_000n,
        rawAward: 6_200_000_000n,
      },
    });
    expect(
      readSeededEvents(round.events, 5_000_000_000n).events.at(-1)
        ?.runningTotal,
    ).toBe(5_000_000_000n);
    expect(() =>
      readPlayback({ ...selected, round: { ...seeded, events: round.events } }),
    ).toThrow(/credit/u);
    expect(() =>
      readPlayback({
        ...selected,
        round: {
          ...round,
          maximumReturn: {
            ...round.maximumReturn,
            policy: { version: 2, kind: "capped-continuation" },
          },
        },
      }),
    ).toThrow(/version/u);
    expect(() =>
      readPlayback({
        ...selected,
        round: {
          ...round,
          maximumReturn: {
            ...round.maximumReturn,
            policy: { version: 1, kind: "natural-limit" },
          },
        },
      }),
    ).toThrow(/credit/u);
    expect(() =>
      readPlayback({
        ...selected,
        round: {
          ...round,
          maximumReturn: { ...round.maximumReturn, rawAward: "6200000001" },
        },
      }),
    ).toThrow(/maximum return/u);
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

  it("accepts evaluator version 2 on the seeded v1 envelope", () => {
    const round = { ...seeded, evaluatorVersion: 2 };
    expect(readPlayback({ ...selected, round }).events).toHaveLength(12);
  });

  it("uses the supplied cells for the matching credit only", () => {
    const source = {
      ...selected,
      recordedAwards: {
        "base-pay": {
          gridSequence: 7,
          positions: [
            [2, 1],
            [4, 0],
          ],
        },
      },
    };
    for (const [input, positions] of [
      [source, ["2,1", "4,0"]],
      [selected, []],
    ] as const) {
      const playback = readPlayback(input);
      expect([
        ...projectFrame(playback, playback.events[7]!).positions,
      ]).toEqual([]);
      expect([
        ...projectFrame(playback, playback.events[8]!).positions,
      ]).toEqual(positions);
      expect([
        ...projectFrame(playback, playback.events[10]!).positions,
      ]).toEqual([]);
    }
  });

  it.each([
    ["missing credit", "unknown", 7, [[0, 0]]],
    ["future reveal reference", "base-pay", 10, [[0, 0]]],
    ["non-grid reference", "base-pay", 6, [[0, 0]]],
    ["negative reel", "base-pay", 7, [[-1, 0]]],
    ["out-of-bounds reel", "base-pay", 7, [[5, 0]]],
    ["out-of-bounds row", "base-pay", 7, [[0, 3]]],
    ["fractional row", "base-pay", 7, [[0, 0.5]]],
    ["wrong tuple length", "base-pay", 7, [[0, 1, 2]]],
    [
      "duplicate cell",
      "base-pay",
      7,
      [
        [0, 1],
        [0, 1],
      ],
    ],
    ["empty positions", "base-pay", 7, []],
  ])("rejects an overlay with %s", (_case, credit, gridSequence, positions) => {
    expect(() =>
      readPlayback({
        ...selected,
        recordedAwards: { [credit]: { gridSequence, positions } },
      }),
    ).toThrow(/invalid/i);
  });

  it("rejects a credit reference to an earlier grid after a new reveal", () => {
    const reveal = seeded.events[7]!;
    const round = {
      ...seeded,
      rules: { ...seeded.rules, stepLimit: 11 },
      events: [
        ...seeded.events.slice(0, 8),
        reveal,
        ...seeded.events.slice(8),
      ].map((event, sequence) => ({ ...event, sequence })),
    };
    expect(() =>
      readPlayback({
        ...selected,
        round,
        recordedAwards: {
          "base-pay": { gridSequence: 7, positions: [[0, 0]] },
        },
      }),
    ).toThrow(/grid/i);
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

describe("seeded scoped state", () => {
  const base = ["base"];
  const outer = [...base, "outer"];
  const inner = [...outer, "inner"];

  function event(modePath: string[], payload: object) {
    return { modePath, payload, delta: "0", runningTotal: "0" };
  }

  function counter(
    scope: string,
    value: number,
    previous: number | null = null,
  ) {
    return {
      kind: "variable-set",
      scope,
      id: "count_1.a-z",
      previous: previous === null ? null : { type: "counter", value: previous },
      value: { type: "counter", value },
    };
  }

  const trace = [
    event(base, { kind: "round-started" }),
    event(base, counter("round", 1)),
    event(base, { kind: "spin-started" }),
    event(base, counter("spin", 2)),
    event(base, counter("spin", 3, 2)),
    event(base, { kind: "spin-started" }),
    event(base, counter("spin", 4)),
    event(outer, { kind: "feature-entered" }),
    event(outer, counter("feature", 5)),
    event(outer, { kind: "spin-started" }),
    event(outer, counter("spin", 6)),
    event(inner, { kind: "feature-entered" }),
    event(inner, counter("feature", 7)),
    event(inner, { kind: "spin-started" }),
    event(inner, counter("spin", 8)),
    event(inner, { kind: "feature-exited" }),
    event(outer, counter("feature", 9, 5)),
    event(outer, { kind: "spin-started" }),
    event(outer, counter("spin", 10)),
    event(outer, { kind: "feature-exited" }),
    event(base, counter("round", 11, 1)),
    event(base, { kind: "round-completed", reason: "finished" }),
  ].map((record, sequence) => ({ ...record, sequence }));

  it("resumes parent feature values, keeps round state and clears spin on transitions", () => {
    const playback = readPlayback({
      kind: "scenario",
      events: trace,
      forcedGridSequences: [],
    });
    const variablesAt = (sequence: number) =>
      projectFrame(playback, playback.events[sequence]!).variables;
    expect([...variablesAt(15).feature!.values()]).toEqual([
      { type: "counter", value: 7 },
    ]);
    expect([...variablesAt(15).spin!.values()]).toEqual([
      { type: "counter", value: 8 },
    ]);
    expect([...variablesAt(16).feature!.values()]).toEqual([
      { type: "counter", value: 9 },
    ]);
    expect(variablesAt(16).spin?.size ?? 0).toBe(0);
    expect(variablesAt(20).feature).toBeUndefined();
    expect([...variablesAt(20).round.values()]).toEqual([
      { type: "counter", value: 11 },
    ]);
  });

  it.each([
    [1, counter("round", 1, 0), /previous/],
    [4, counter("spin", 3), /previous/],
    [
      4,
      {
        ...counter("spin", 3),
        previous: { type: "flag", value: false },
        value: { type: "flag", value: true },
      },
      /previous/,
    ],
    [6, counter("spin", 4, 3), /previous/],
    [8, counter("spin", 5, 4), /inactive/],
    [12, counter("feature", 7, 5), /previous/],
    [12, counter("spin", 7, 6), /inactive/],
    [16, counter("feature", 9, 7), /previous/],
    [16, counter("spin", 9), /inactive/],
    [20, counter("spin", 11), /inactive/],
    [20, counter("round", 11, 9), /previous/],
  ])("rejects stale state at event %s", (sequence, payload, error) => {
    const events = trace.map((record) =>
      record.sequence === sequence ? { ...record, payload } : record,
    );
    expect(() => readSeededEvents(events)).toThrow(error);
  });

  it.each(["with space", "é", "base\n", "x".repeat(65)])(
    "rejects invalid seeded identifiers (%j)",
    (invalidId) => {
      const replaceEvent = (sequence: number, update: object) => ({
        ...seeded,
        events: seeded.events.map((event) =>
          event.sequence === sequence ? { ...event, ...update } : event,
        ),
      });
      const roundVariants = [
        {
          ...seeded,
          events: seeded.events.map((event) => ({
            ...event,
            modePath: [invalidId, ...event.modePath.slice(1)],
          })),
        },
        replaceEvent(1, { payload: { ...counter("round", 1), id: invalidId } }),
        replaceEvent(2, {
          payload: { ...seeded.events[2]!.payload, id: invalidId },
        }),
        replaceEvent(7, {
          payload: {
            ...seeded.events[7]!.payload,
            columns: Array.from({ length: 5 }, () => [
              invalidId,
              "blue",
              "coral",
            ]),
          },
        }),
        replaceEvent(8, {
          payload: { ...seeded.events[8]!.payload, id: invalidId },
        }),
      ];
      for (const round of roundVariants) {
        expect(() => readPlayback({ ...selected, round })).toThrow(
          /invalid ID/,
        );
      }
    },
  );
});
