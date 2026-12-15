import { describe, expect, it, vi } from "vitest";
import examples from "../../../../docs/solar-ridge/service/examples.json";
import studies from "../../../../docs/solar-ridge/service/study.json";
import reference from "../../../../docs/solar-ridge/reference/runs.json";
import {
  createServiceClient,
  decodePlan,
  decodeRun,
  decodeServiceError,
  InvalidResponseError,
  MAX_REPLAY_BYTES,
  parseRunSpec,
  RunSpecError,
  serializeRunSpec,
  ServiceError,
  ServiceNetworkError,
  validGameId,
} from "./service";
import type { SearchSpec } from "./service";

const signal = () => new AbortController().signal;
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });

function example(name: string) {
  const fixture = examples.find((entry) => entry.name === name);
  if (!fixture) throw new Error(`Missing contract example ${name}`);
  return fixture;
}

const complete = example("complete");
const completeSpec = parseRunSpec(complete.request.body);
const completeRun = complete.response.body;
const completePlan = completeRun.plan;
if (!completePlan) throw new Error("Missing complete plan.");
const gameId = "12345678-1234-4321-8abc-123456789abc";
const otherGameId = "12345678-1234-4321-8abc-123456789abd";

describe("v1 comparison validation", () => {
  it("fits two complete 1,000-swap chains of ten-digit seeds under 64 KiB", async () => {
    const seed = 4_294_965_295;
    const spec = parseRunSpec({
      ...completeSpec,
      seed,
      budget: 2_001,
      poolSize: 1,
      rtpPercent: 0,
      hitPercent: 0,
      thresholds: Array<number>(9).fill(1),
    });
    const baselineSpec = { ...spec, seed: seed + 1_000, budget: 1_001 };
    const activePairs = Array.from({ length: 1_000 }, (_, index) => [
      seed + index * 2,
      seed + (index + 1) * 2,
    ]);
    const baselinePairs = Array.from({ length: 1_000 }, (_, index) => [
      seed + 1_000 + index,
      seed + 1_001 + index,
    ]);
    const input = (inputSpec: typeof spec, pairs: number[][]) => ({
      gameId,
      spec: inputSpec,
      swaps: pairs.map(([retainedSeed, replacementSeed]) => ({
        retainedSeed: retainedSeed!,
        replacementSeed: replacementSeed!,
      })),
    });
    const active = input(spec, activePairs);
    const baseline = input(baselineSpec, baselinePairs);
    let bytes = 0;
    const client = createServiceClient((path, body) => {
      expect(path).toBe("/api/v1/compare");
      bytes = new TextEncoder().encode(body).byteLength;
      expect(JSON.parse(body) as unknown).toEqual({
        active: { ...active, swaps: activePairs },
        baseline: { ...baseline, swaps: baselinePairs },
      });
      return Promise.resolve(
        json(
          {
            error: {
              code: "service_busy",
              message: "Retry shortly.",
              path: null,
            },
          },
          503,
        ),
      );
    });
    const run = decodeRun(completeRun, completeSpec);
    await expect(
      client.compare(
        active,
        baseline,
        { active: run, baseline: run },
        signal(),
      ),
    ).rejects.toMatchObject({ details: { code: "service_busy" } });
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(65_536);
  });

  it("sends game IDs and full ordered swaps and rejects inconsistent results", async () => {
    const run = decodeRun(completeRun, completeSpec);
    const supply = {
      estimatedDraws: "4",
      lastFillAt: 5,
      shortage: 0,
      candidateSupply: [2, 2, 0, 0, 0, 0, 0, 0, 0],
    };
    const change = {
      counts: Array<number>(9).fill(0),
      count: 0,
      twicePayout: 0,
      rtpPp: 0,
      hitPp: 0,
      sigma: 0,
    };
    const comparison = {
      active: supply,
      baseline: supply,
      candidates: change,
      retained: change,
      sharedSeedCount: 3,
      sharedSeedPercent: 75,
    };
    const active = {
      gameId,
      spec: completeSpec,
      swaps: [
        { retainedSeed: 0, replacementSeed: 3 },
        { retainedSeed: 3, replacementSeed: 5 },
      ],
    };
    const baseline = { gameId, spec: completeSpec, swaps: [] };
    const client = createServiceClient((path, body) => {
      expect(path).toBe("/api/v1/compare");
      expect(JSON.parse(body) as unknown).toEqual({
        active: {
          ...active,
          swaps: [
            [0, 3],
            [3, 5],
          ],
        },
        baseline,
      });
      return Promise.resolve(json(comparison));
    });
    const results = { active: run, baseline: run };
    await expect(
      client.compare(active, baseline, results, signal()),
    ).resolves.toEqual(comparison);
    for (const response of [
      { ...comparison, sharedSeedPercent: 100 },
      { ...comparison, active: { ...supply, estimatedDraws: 4 } },
      {
        ...comparison,
        baseline: { ...supply, candidateSupply: [4, 2, 0, 0, 0, 0, 0, 0, 0] },
      },
      { ...comparison, candidates: { ...change, rtpPp: null } },
      { ...comparison, extra: true },
    ]) {
      const wrong = createServiceClient(() => Promise.resolve(json(response)));
      await expect(
        wrong.compare(active, baseline, results, signal()),
      ).rejects.toBeInstanceOf(InvalidResponseError);
    }
    const mismatched = createServiceClient((_, body) => {
      expect(JSON.parse(body) as unknown).toMatchObject({
        active: { gameId },
        baseline: { gameId: otherGameId },
      });
      return Promise.resolve(
        json(
          {
            error: {
              code: "mismatched_game_ids",
              message: "Choose a baseline from the same game.",
              path: "/baseline/gameId",
            },
          },
          422,
        ),
      );
    });
    await expect(
      mismatched.compare(
        active,
        { ...baseline, gameId: otherGameId },
        results,
        signal(),
      ),
    ).rejects.toMatchObject({ details: { code: "mismatched_game_ids" } });
    expect(() =>
      client.compare(
        active,
        { ...baseline, gameId: gameId.toUpperCase() },
        results,
        signal(),
      ),
    ).toThrow(RunSpecError);
  });
});

describe("v1 replay validation", () => {
  const gameId = "abcd0000-0000-4000-8000-000000000001";
  const swaps = [
    { retainedSeed: 0, replacementSeed: 3 },
    { retainedSeed: 2, replacementSeed: 6 },
  ];
  const metadata = {
    gameId,
    title: "Solar Ridge",
    spec: completeSpec,
    swaps,
    fingerprint: "a".repeat(64),
  };
  const replayed = { ...metadata, run: completeRun };
  const raw = JSON.stringify(
    {
      schemaVersion: 1,
      engineVersion: 1,
      kind: "pool",
      ...metadata,
      checks: completeRun.checks,
      shuffledSeeds: [3, 4, 1, 6],
    },
    null,
    2,
  );

  it("requires a lowercase UUID with version 4 and an RFC variant", () => {
    expect(validGameId(gameId)).toBe(true);
    for (const invalid of [
      gameId.toUpperCase(),
      gameId.replace("-4000-", "-7000-"),
      gameId.replace("-8000-", "-7000-"),
      gameId + "\n",
      { gameId },
    ]) {
      expect(validGameId(invalid)).toBe(false);
    }
  });

  it("rejects an oversized file before reading any bytes or posting it", async () => {
    const file = new Blob([new Uint8Array(MAX_REPLAY_BYTES + 1)]);
    const read = vi.spyOn(file, "arrayBuffer");
    const transport = vi.fn(() => Promise.resolve(json(replayed)));
    await expect(
      createServiceClient(transport).replayFile(file, signal()),
    ).rejects.toThrow(/at most 8 MiB/);
    expect(read).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects reordered edits even when both orders produce the same retained seeds", async () => {
    const file = new Blob([raw], { type: "application/json" });
    const transport = createServiceClient((path, submitted) => {
      expect(path).toBe("/api/v1/replay");
      expect(submitted).toBe(raw);
      return Promise.resolve(json(replayed));
    });
    await expect(transport.replayFile(file, signal())).resolves.toMatchObject({
      swaps,
      edit: { shuffledSeeds: [3, 4, 1, 6] },
    });
    const reordered = createServiceClient(() =>
      Promise.resolve(json({ ...replayed, swaps: [...swaps].reverse() })),
    );
    await expect(reordered.replayFile(file, signal())).rejects.toBeInstanceOf(
      InvalidResponseError,
    );
  });
});

describe("v1 swap validation", () => {
  const original = decodeRun(completeRun, completeSpec);
  const swaps = [{ retainedSeed: 0, replacementSeed: 3 }];
  const fingerprint = "e".repeat(64);

  it("accepts only the exact sampling order and a canonical digest", async () => {
    const client = createServiceClient((path, submitted) => {
      expect(path).toBe("/api/v1/swaps");
      expect(JSON.parse(submitted) as unknown).toEqual({
        spec: completeSpec,
        swaps,
      });
      return Promise.resolve(
        json({ shuffledSeeds: [3, 4, 1, 2], fingerprint }),
      );
    });
    await expect(
      client.swap(completeSpec, original, swaps, signal()),
    ).resolves.toEqual({
      shuffledSeeds: [3, 4, 1, 2],
      fingerprint,
    });
    for (const response of [
      { shuffledSeeds: [4, 3, 1, 2], fingerprint },
      { shuffledSeeds: [3, 4, 1, 2], fingerprint: fingerprint.toUpperCase() },
      { shuffledSeeds: [3, 4, 1, 2], fingerprint: fingerprint + "\n" },
      { shuffledSeeds: [3, 4, 1, 2], fingerprint, extra: true },
    ]) {
      const wrong = createServiceClient(() => Promise.resolve(json(response)));
      await expect(
        wrong.swap(completeSpec, original, swaps, signal()),
      ).rejects.toBeInstanceOf(InvalidResponseError);
    }
    expect(original.shuffledSeeds).toEqual([0, 4, 1, 2]);
  });
});

describe("v1 example exchanges", () => {
  it.each(examples)("$name", async (fixture) => {
    const { status, body } = fixture.response;
    if (status !== 200) {
      const error = decodeServiceError(status, body);
      expect(error).toBeInstanceOf(ServiceError);
      expect(error).toMatchObject({ status, details: body.error });
      return;
    }
    const spec = parseRunSpec(fixture.request.body);
    const client = createServiceClient((path, submitted, abortSignal) => {
      expect(path).toBe(fixture.request.path);
      expect(JSON.parse(submitted)).toEqual(fixture.request.body);
      expect(abortSignal.aborted).toBe(false);
      return Promise.resolve(json(body, status));
    });
    const result =
      fixture.request.path === "/api/v1/plan"
        ? await client.plan(spec, signal())
        : await client.generate(spec, signal());
    expect(result).toEqual(body);
  });

  it.each(studies)(
    "round-trips the $name study input against the reference thresholds",
    ({ request, name }) => {
      const saved = reference.runs.find((run) => run.name === name);
      if (!saved) throw new Error(`Missing study vector ${name}`);
      const parsed: unknown = JSON.parse(serializeRunSpec(request.body));
      expect(parsed).toEqual(request.body);
      expect(parsed).toMatchObject({
        seed: reference.seed,
        thresholds: saved.thresholds,
      });
    },
  );

  it("preserves adjacent binary64 percentages and the largest actual estimate below the u64 boundary", async () => {
    const fixed = parseRunSpec(example("fixed-plan").request.body);
    expect(fixed.rtpPercent).toBe(25.000000000000004);
    expect(fixed.hitPercent).toBe(50.00000000000001);
    const spec = parseRunSpec({
      ...completeSpec,
      seed: 4_294_967_295,
      budget: 1,
      poolSize: 1,
      rtpPercent: 0,
      hitPercent: 0,
      thresholds: [5.421010862427523e-20, 1, 1, 1, 1, 1, 1, 1, 1],
    });
    const response = {
      quotas: [1, 0, 0, 0, 0, 0, 0, 0, 0],
      targetSigma: 0,
      keepPercent: 100,
      estimatedDraws: "18446744073709547520",
      limitingBucket: 0,
      rtpContributionPoints: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    };
    const client = createServiceClient((_, body) => {
      expect(body).toContain('"seed":4294967295');
      expect(body).toContain("5.421010862427523e-20");
      return Promise.resolve(json(response));
    });
    await expect(client.plan(spec, signal())).resolves.toMatchObject({
      estimatedDraws: "18446744073709547520",
    });
  });

  it.each([
    "unknown-field",
    "empty-pool",
    "budget-over-limit",
    "decreasing-thresholds",
    "wrong-quota-total",
    "seed-range-overflow",
  ])("rejects %s as bad input before serializing", (name) => {
    const fixture = example(name);
    expect(() => serializeRunSpec(fixture.request.body)).toThrow(RunSpecError);
  });
});

describe("generation response", () => {
  it("keeps the recorded shuffled IDs and detects a discarded seed substituted for a kept seed", () => {
    expect(decodeRun(completeRun, completeSpec)).toMatchObject({
      shuffledSeeds: [0, 4, 1, 2],
      lastFillAt: 5,
    });
    expect(() =>
      decodeRun({ ...completeRun, shuffledSeeds: [0, 5, 1, 2] }, completeSpec),
    ).toThrow(InvalidResponseError);
  });

  it.each([
    { shuffledSeeds: [0, 4, 0, 2] },
    { shuffledSeeds: [0, 4, 99, 2] },
    { shuffledSeeds: [0, 4, 1] },
    { drawBuckets: [0, 0, 1, 0, 1, 0, 1, 9] },
    { drawBuckets: [0, 0, 1, 0, 1, 0, 1, 2] },
    { drawBuckets: [0, 0, 1, 0, 1, 0, 1] },
    { bucketFillAt: [2, 4, null, null, null, null, null, null, null] },
    { lastFillAt: null },
    { lastFillAt: 0 },
    { checks: { ...completeRun.checks, quotas: false } },
    { retained: { ...completeRun.retained, rtpPercent: null } },
    { candidates: { ...completeRun.candidates, twicePayout: 5 } },
    { candidates: { ...completeRun.candidates, rtpPercent: 0 } },
    { candidates: { ...completeRun.candidates, extra: true } },
    { extra: true },
  ])("rejects inconsistent data in %j", (override) => {
    expect(() =>
      decodeRun({ ...completeRun, ...override }, completeSpec),
    ).toThrow(InvalidResponseError);
  });
});

describe("search response", () => {
  const spec: SearchSpec = {
    ...completeSpec,
    quotas: { mode: "fixed", counts: [2, 2, 0, 0, 0, 0, 0, 0, 0] },
    thresholds: [0.25, 1, 1, 1, 1, 1, 1, 1, 1],
  };
  const original = {
    score: 0.5,
    estimatedDraws: "8",
    limitingBucket: 0,
    thresholds: spec.thresholds,
  };
  const optimum = {
    score: 1,
    estimatedDraws: "4",
    limitingBucket: 0,
    thresholds: [0.5, 1, 1, 1, 1, 1, 1, 1, 1],
  };
  const search = {
    generations: Array.from({ length: 33 }, (_, generation) => ({
      generation,
      candidate: generation < 2 ? original : optimum,
    })),
    selected: { generation: 32, candidate: optimum },
    proportional: optimum,
  };

  function withCandidate(
    generation: number,
    candidate: (typeof search.generations)[number]["candidate"],
  ) {
    return search.generations.map((entry) =>
      entry.generation === generation ? { generation, candidate } : entry,
    );
  }

  it("sends the frozen source spec and returns the validated generation history", async () => {
    const client = createServiceClient((path, body) => {
      expect(path).toBe("/api/v1/search");
      expect(JSON.parse(body) as unknown).toEqual(spec);
      return Promise.resolve(json(search));
    });
    await expect(client.search(spec, signal())).resolves.toEqual(search);
  });

  it.each([
    { selected: { generation: 31, candidate: optimum } },
    { selected: { generation: 32, candidate: original } },
    { proportional: { ...optimum, thresholds: original.thresholds } },
    { generations: search.generations.slice(1) },
    {
      generations: withCandidate(2, { ...optimum, estimatedDraws: "5" }),
    },
    {
      generations: withCandidate(2, {
        ...optimum,
        thresholds: original.thresholds,
      }),
    },
    {
      generations: withCandidate(3, original),
    },
  ])("rejects inconsistent search data in %j", async (override) => {
    const client = createServiceClient(() =>
      Promise.resolve(json({ ...search, ...override })),
    );
    await expect(client.search(spec, signal())).rejects.toBeInstanceOf(
      InvalidResponseError,
    );
  });
});

describe("planning response", () => {
  it.each([
    { estimatedDraws: "18446744073709551616" },
    { estimatedDraws: "04" },
    { estimatedDraws: 4 },
    { estimatedDraws: "5" },
    { limitingBucket: 1 },
    { keepPercent: 0 },
    { targetSigma: -0.25 },
    { targetSigma: 0.5 },
    { quotas: [2, 1, 0, 0, 0, 0, 0, 0, 0] },
    { rtpContributionPoints: [0, 24, 0, 0, 0, 0, 0, 0, 0] },
    { extra: true },
  ])("rejects inconsistent data in %j", (override) => {
    expect(() =>
      decodePlan({ ...completePlan, ...override }, completeSpec),
    ).toThrow(InvalidResponseError);
  });

  it("rejects a response that silently substitutes fitted quotas for a valid explicit request", () => {
    const spec = parseRunSpec(example("fixed-plan").request.body);
    expect(() => decodePlan(completePlan, spec)).toThrow(
      /changed the explicit quotas/i,
    );
  });
});

describe("transport and error responses", () => {
  it("gives an actionable typed service error from a valid 422 response", async () => {
    const fixture = example("infeasible-targets");
    const client = createServiceClient(() =>
      Promise.resolve(json(fixture.response.body, 422)),
    );
    await expect(
      client.plan(parseRunSpec(fixture.request.body), signal()),
    ).rejects.toMatchObject({
      status: 422,
      details: { code: "infeasible_targets", path: null },
      message: "Raise RTP or lower the hit target for this pool size.",
    });
  });

  it.each([
    {
      status: 500,
      error: {
        code: "infeasible_targets",
        message: "Change targets.",
        path: null,
      },
    },
    {
      status: 422,
      error: {
        code: "infeasible_targets",
        message: "Change targets.",
        path: "/bad~2pointer",
      },
    },
    {
      status: 422,
      error: { code: "infeasible_targets", message: "   ", path: null },
    },
    {
      status: 422,
      error: {
        code: "infeasible_targets",
        message: "Change targets.",
        path: null,
        bucket: 0,
      },
    },
    {
      status: 422,
      error: {
        code: "unsupplied_quota",
        message: "Change odds.",
        path: "/thresholds",
      },
    },
    {
      status: 422,
      error: {
        code: "unsupplied_quota",
        message: "Change odds.",
        path: "/thresholds",
        bucket: 9,
      },
    },
  ])("rejects malformed service error data in %j", ({ status, error }) => {
    expect(() => decodeServiceError(status, { error })).toThrow(
      InvalidResponseError,
    );
  });

  it.each([
    [
      "malformed JSON",
      () =>
        new Response("{", { headers: { "content-type": "application/json" } }),
    ],
    [
      "incorrect media type",
      () =>
        new Response(JSON.stringify(completePlan), {
          headers: { "content-type": "text/plain" },
        }),
    ],
    [
      "invalid UTF-8",
      () =>
        new Response(new Uint8Array([0xc3, 0x28]), {
          headers: { "content-type": "application/json" },
        }),
    ],
    ["undocumented success status", () => json(completePlan, 201)],
    [
      "response beyond the byte limit",
      () =>
        new Response("é".repeat(4_194_305), {
          headers: { "content-type": "application/json" },
        }),
    ],
  ])("rejects %s", async (_, response) => {
    const client = createServiceClient(() => Promise.resolve(response()));
    await expect(client.plan(completeSpec, signal())).rejects.toBeInstanceOf(
      InvalidResponseError,
    );
  });

  it("accepts service_busy only with HTTP 503", () => {
    const error = {
      code: "service_busy",
      message: "The service is busy with other runs. Retry after a short wait.",
      path: null,
    };
    expect(decodeServiceError(503, { error })).toMatchObject({
      details: error,
    });
    expect(() => decodeServiceError(500, { error })).toThrow(
      InvalidResponseError,
    );
  });

  it("accepts a JSON response exactly at the byte limit", async () => {
    const serialized = JSON.stringify(completePlan);
    const body = serialized.padEnd(8_388_608);
    const client = createServiceClient(() =>
      Promise.resolve(
        new Response(body, {
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await expect(client.plan(completeSpec, signal())).resolves.toEqual(
      completePlan,
    );
  });

  it("distinguishes a failed connection from an invalid response", async () => {
    const client = createServiceClient(() =>
      Promise.reject(new Error("offline")),
    );
    await expect(client.plan(completeSpec, signal())).rejects.toBeInstanceOf(
      ServiceNetworkError,
    );
  });

  it("propagates cancellation even if the transport returns a success", async () => {
    const controller = new AbortController();
    const client = createServiceClient(() => {
      controller.abort();
      return Promise.resolve(json(completePlan));
    });
    await expect(
      client.plan(completeSpec, controller.signal),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("cancels a streaming response even when the transport ignores the abort signal", async () => {
    const controller = new AbortController();
    let startReading!: () => void;
    const reading = new Promise<void>((resolve) => {
      startReading = resolve;
    });
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull: startReading,
        cancel: () => {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const client = createServiceClient(() =>
      Promise.resolve(
        new Response(stream, {
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const pending = client.plan(completeSpec, controller.signal);
    const abortResult = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });
    await reading;
    controller.abort();
    await abortResult;
    expect(cancelled).toBe(true);
  });
});
