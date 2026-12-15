import { expect, it } from "vitest";
import examples from "../../../../docs/symbol-model/v2/examples.json";
import { convergenceCheckpoints } from "../overview/convergence";
import { createPlaybackHistory } from "../playback/history";
import { decodeSymbolRun, parseSymbolRunSpec } from "./index";
import { symbolOverview, symbolPlayback, symbolShortage } from "./live-run";
import { decodeSymbolPlan } from "./results";

function exampleRun(name: string) {
  const example = examples.find((entry) => entry.name === name);
  if (
    !example ||
    typeof example.response.body !== "object" ||
    !("plan" in example.response.body)
  )
    throw new Error("Expected a sample run.");
  const spec = parseSymbolRunSpec(JSON.stringify(example.request.body));
  const decoded = decodeSymbolRun(
    JSON.stringify(example.response.body),
    spec,
    decodeSymbolPlan(JSON.stringify(example.response.body.plan), spec),
  );
  return { ...decoded, spec };
}

it("uses run-local keys and gives an unseen payout zero quota without losing its RTP", () => {
  const run = exampleRun("sampled-run-with-unseen-key");
  const playback = symbolPlayback(run);
  const history = createPlaybackHistory(playback);
  const overview = symbolOverview("test", run, playback);

  expect(playback.quotas).toEqual([1, 0, 0]);
  expect(history.firstDivergence?.draw).toBe(2);
  expect(history.snapshot(3)).toMatchObject({
    candidateRtp: 100 / 3,
    retainedRtp: 0,
  });
  expect(history.latestSeeds(3)[1]).toMatchObject({ bucket: 2, kept: false });
  expect(
    overview.run.exactReturns?.find(({ id }) => id === "1/1"),
  ).toMatchObject({
    unseen: true,
    quota: 0,
    candidateCount: 1,
    retainedCount: 0,
  });
  expect(
    overview.run.buckets.reduce((sum, row) => sum + row.candidateCount, 0),
  ).toBe(3);
});

it("keeps convergence's shuffled sample order distinct from Playback's retained draw order", () => {
  const run = exampleRun("complete-with-later-discards");
  const playback = symbolPlayback(run);
  const overview = symbolOverview("test", run, playback);
  const history = createPlaybackHistory(playback);
  const { candidatePayouts, shuffledRetainedPayouts, stakeUnits } =
    overview.history;

  expect(history.firstDivergence?.draw).toBe(4);
  expect(history.lastFill?.draw).toBe(30);
  expect(shuffledRetainedPayouts).toEqual([0, 300, 0, 100]);
  expect(history.snapshot(2).retainedRtp).toBe(150);
  expect(convergenceCheckpoints(candidatePayouts, 1, stakeUnits).get(36)).toBe(
    400 / 9,
  );
  expect(
    convergenceCheckpoints(shuffledRetainedPayouts, 1, stakeUnits).get(4),
  ).toBe(100);
  expect(
    overview.run.buckets.reduce(
      (sum, row) => sum + (row.retainedPayout ?? 0),
      0,
    ),
  ).toBe(4);
});

it.each([
  ["short-run", 3, 0],
  ["empty-run", 4, null],
] as const)("reports exact recovery deficits for %s", (name, missing, rtp) => {
  const run = exampleRun(name);
  const playback = symbolPlayback(run);
  const history = createPlaybackHistory(playback);

  expect(history.snapshot(history.budget)).toMatchObject({
    outcome: "short",
    candidateRtp: rtp,
    retainedRtp: rtp,
  });
  expect(symbolShortage(run)?.missing).toBe(missing);
  expect(
    symbolShortage(run)?.deficits.reduce((sum, row) => sum + row.missing, 0),
  ).toBe(missing);
});

it("compares exact traces after repeated fractional payouts before plotting RTP", () => {
  const history = createPlaybackHistory({
    bucketIndices: [...Array<number>(10).fill(0), 1],
    quotas: [1, 1],
    payouts: [0.1, 0.2],
    startingSeed: 1,
    targetRtp: 15,
    exactPayouts: {
      units: [30, 60],
      stakeUnits: 300,
      groups: [{ label: "<1×", buckets: [0, 1] }],
      labels: ["1/10×", "1/5×"],
      fillAt: [1, 11],
      unseen: [false, false],
      detailOrder: [0, 1],
    },
  });
  expect(history.snapshot(9)).toMatchObject({
    candidateRtp: 10,
    retainedRtp: 10,
  });
  expect(history.firstDivergence?.draw).toBe(11);
  expect(history.snapshot(11)).toMatchObject({
    candidateRtp: 120 / 11,
    retainedRtp: 15,
  });
});
