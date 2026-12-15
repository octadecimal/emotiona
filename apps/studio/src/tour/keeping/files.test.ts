import { expect, test, vi } from "vitest";
import { fileExamples, prepareCheckRuns } from "./files";
import type { Run, RunSpec } from "../../targets/service";

test("Checks setup keeps a successful short run on retry and links the variant", async () => {
  const short = recordedRun("diagnostic");
  const variant = recordedRun("pool");
  const generate = vi
    .fn<(spec: RunSpec, signal: AbortSignal) => Promise<Run>>()
    .mockResolvedValueOnce(short)
    .mockRejectedValueOnce(new Error("variant unavailable"))
    .mockResolvedValueOnce(variant);
  const installed = new Map<string, { id: string; sourceRunId?: string }>();
  const install = vi.fn(
    (kind: string, _spec: RunSpec, _result: Run, sourceRunId?: string) => {
      const entry = {
        id: String(installed.size + 1),
        ...(sourceRunId === undefined ? {} : { sourceRunId }),
      };
      installed.set(kind, entry);
      return entry;
    },
  );
  const signal = new AbortController().signal;

  const prepare = () =>
    prepareCheckRuns(
      { generate, find: (kind) => installed.get(kind), install },
      signal,
    );
  await expect(prepare()).rejects.toThrow("variant unavailable");
  await prepare();
  await prepare();

  expect(generate).toHaveBeenCalledTimes(3);
  expect(generate.mock.calls.map(([spec]) => spec.thresholds[0])).toEqual([
    0.776, 0.6975777283586911, 0.6975777283586911,
  ]);
  expect(
    install.mock.calls.map(([kind, , result, source]) => [
      kind,
      result,
      source,
    ]),
  ).toEqual([
    ["short", short, undefined],
    ["optimized", variant, "1"],
  ]);
  expect(installed.get("optimized")?.sourceRunId).toBe(
    installed.get("short")?.id,
  );
});

test("Checks setup never publishes a run returned after cancellation", async () => {
  const controller = new AbortController();
  const generate = vi.fn(() => {
    controller.abort();
    return Promise.resolve(recordedRun("diagnostic"));
  });
  const install = vi.fn();
  await expect(
    prepareCheckRuns(
      { generate, install, find: () => undefined },
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(install).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledTimes(1);
});

function recordedRun(kind: "diagnostic" | "pool"): Run {
  const { run, spec } = fileExamples[kind];
  if (spec.quotas.mode !== "fixed") throw new Error("Expected fixed quotas.");
  const matchingBuckets = (values: number[]) =>
    spec.thresholds.map(
      (_, index) => values[index],
    ) as unknown as Run["plan"]["quotas"];
  const metrics = (data: typeof run.candidates) => ({
    counts: matchingBuckets(data.counts),
    count: data.n,
    twicePayout: data.twicePayout,
    rtpPercent: data.rtpPercent,
    hitPercent: null,
    sigma: null,
  });
  const passed = kind === "pool";
  return {
    plan: {
      quotas: spec.quotas.counts,
      targetSigma: 1,
      keepPercent: null,
      estimatedDraws: String(run.estimatedDraws),
      limitingBucket: 0,
      rtpContributionPoints: spec.quotas.counts,
    },
    candidates: metrics(run.candidates),
    retained: metrics(run.retained),
    checks: {
      rtp: passed,
      hitRate: passed,
      volatility: passed,
      poolSize: passed,
      quotas: passed,
    },
    shuffledSeeds: run.firstFiveShuffledSeeds,
    drawBuckets: [],
    bucketFillAt: [null, null, null, null, null, null, null, null, null],
    lastFillAt: run.lastFillAt,
  };
}
