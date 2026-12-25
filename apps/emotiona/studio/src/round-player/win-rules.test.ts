import { expect, it } from "vitest";
import fixture from "../../../../../libs/emotiona/contract/tests/fixtures/win-rules-v4.json";
import { resolveLines } from "../round-contract/resolution";
import { projectFrame } from "./frame";
import { readPlayback } from "./source";

it("uses the v4 identity and highlights only accepted and credited cells", async () => {
  const resolved = await resolveLines(JSON.stringify(fixture.draft));
  expect(resolved.mathHash).toBe(fixture.round.snapshotId);
  const source = {
    kind: "selected",
    protocol: "seeded-v1",
    round: fixture.round,
  } as const;
  const playback = readPlayback(source);
  for (const sequence of [8, 9]) {
    const event = playback.events[sequence];
    if (!event) throw new Error("Missing fixture event.");
    expect([...projectFrame(playback, event).positions]).toEqual([
      "0,1",
      "1,1",
      "2,1",
    ]);
    if (sequence === 8 && event.payload.kind === "win-rules-evaluated") {
      expect(
        event.payload.candidates.map(({ disposition }) => disposition),
      ).toEqual(["accepted", "other-rule"]);
    } else {
      expect(event.delta).toBe(15_000_000n);
    }
  }
  const wrong = structuredClone(fixture.round);
  const credit = wrong.events[9]?.payload;
  if (!credit) throw new Error("Missing fixture credit.");
  credit.id = "win-1";
  expect(() => readPlayback({ ...source, round: wrong })).toThrow(
    /credits disagree/u,
  );
  expect(() =>
    readPlayback({
      ...source,
      round: { ...fixture.round, evaluatorVersion: 2 },
    }),
  ).toThrow(/unexpected Win Rules trace/iu);
});

it("reads a topology round through seeded playback and rejects unknown evaluators", () => {
  const source = {
    kind: "selected",
    protocol: "seeded-v1",
    round: { ...fixture.round, evaluatorVersion: 6 },
  } as const;
  const playback = readPlayback(source);
  expect(playback.events.at(-1)?.runningTotal).toBe(15_000_000n);
  expect(() =>
    readPlayback({
      ...source,
      round: { ...source.round, evaluatorVersion: 999 },
    }),
  ).toThrow("unsupported evaluator version");
});
