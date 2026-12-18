import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PlaytestEvidenceError,
  PlaytestRequestError,
  decodeJobPlaytestResponse,
  decodeNaturalPlaytestResponse,
  encodeSessionSeed,
  fetchJobPlaytest,
  fetchNaturalPlaytest,
  formatSessionSeed,
  freshPlaytestSeed,
  serializeJobPlaytestRequest,
  serializeNaturalPlaytestRequest,
} from "./client";

const MATH_HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const INPUT_DIGEST = "c".repeat(64);
const RESULT_DIGEST = "d".repeat(64);
const JOB_ID = "0123456789abcdef0123456789abcdef";
const SESSION_SEED =
  "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff";

function makeSeedBytes(firstByte: number): number[] {
  return Array.from({ length: 32 }, (_, offset) => (firstByte + offset) & 0xff);
}

function seedTagOf(bytes: readonly number[]): string {
  return bytes
    .slice(0, 4)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function makeSeededRound(
  options: {
    snapshotId?: string;
    seed?: number[];
    cap?: string | null;
    stepLimit?: number;
    total?: string;
    withFeature?: boolean;
    truncated?: boolean;
    maximumReturn?: {
      policy: {
        version: 1;
        kind: "capped-continuation" | "natural-limit" | "pool-exclusion";
      };
      rawAward: string;
      creditedAward: string;
      poolEligible: boolean;
    };
  } = {},
) {
  const snapshotId = options.snapshotId ?? MATH_HASH;
  const seed = options.seed ?? makeSeedBytes(0xab);
  const cap = options.cap === undefined ? "5000000" : options.cap;
  const stepLimit = options.stepLimit ?? 4096;
  const total = options.total ?? "2000000";
  const events: Record<string, unknown>[] = [
    {
      sequence: 0,
      modePath: ["base"],
      delta: "0",
      runningTotal: "0",
      payload: { kind: "round-started" },
    },
    {
      sequence: 1,
      modePath: ["base"],
      delta: "0",
      runningTotal: "0",
      payload: { kind: "spin-started" },
    },
    {
      sequence: 2,
      modePath: ["base"],
      delta: "0",
      runningTotal: "0",
      payload: {
        kind: "grid-revealed",
        stops: [0, 0, 0, 0, 0],
        columns: [
          ["A", "A", "A"],
          ["A", "A", "A"],
          ["A", "A", "A"],
          ["A", "A", "A"],
          ["A", "A", "A"],
        ],
      },
    },
  ];
  if (total !== "0") {
    events.push({
      sequence: events.length,
      modePath: ["base"],
      delta: total,
      runningTotal: total,
      payload: { kind: "award-applied", id: "middle", requested: total },
    });
  }
  if (options.withFeature) {
    events.push({
      sequence: events.length,
      modePath: ["base", "bonus"],
      delta: "0",
      runningTotal: total,
      payload: { kind: "feature-entered" },
    });
    events.push({
      sequence: events.length,
      modePath: ["base", "bonus"],
      delta: "0",
      runningTotal: total,
      payload: { kind: "feature-exited" },
    });
  }
  if (!options.truncated) {
    events.push({
      sequence: events.length,
      modePath: ["base"],
      delta: "0",
      runningTotal: total,
      payload: { kind: "round-completed", reason: "finished" },
    });
  }
  return {
    version: 1,
    streamVersion: 1,
    evaluatorVersion: 1,
    snapshotId,
    seed,
    wager: "1000000",
    rules: { stepLimit, cap },
    total,
    events,
    ...(options.maximumReturn !== undefined
      ? { maximumReturn: options.maximumReturn }
      : {}),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("playtest request serialization", () => {
  it("serializes natural draft and job playtest payloads cleanly", () => {
    const fresh = freshPlaytestSeed();
    expect(fresh).toMatch(/^[0-9a-f]{64}$/u);
    expect(formatSessionSeed(encodeSessionSeed(fresh))).toBe(fresh);

    const draftJson = JSON.stringify({ version: 1, id: "demo" });
    const naturalBody = serializeNaturalPlaytestRequest({
      draft: draftJson,
      mathHash: MATH_HASH,
      sessionSeed: SESSION_SEED,
      startIndex: 5,
      count: 10,
      rules: { stepLimit: 4096, cap: 5_000_000n },
    });
    expect(JSON.parse(naturalBody)).toEqual({
      draft: { version: 1, id: "demo" },
      sessionSeed: encodeSessionSeed(SESSION_SEED),
      startIndex: 5,
      count: 10,
      rules: { stepLimit: 4096, cap: "5000000" },
    });

    const uncappedBody = serializeNaturalPlaytestRequest({
      draft: { version: 1, id: "demo" },
      mathHash: MATH_HASH,
      sessionSeed: SESSION_SEED,
      startIndex: 0,
      count: 1,
      rules: { stepLimit: 512, cap: null },
    });
    expect(JSON.parse(uncappedBody)).toMatchObject({
      rules: { stepLimit: 512, cap: null },
    });

    const jobBody = serializeJobPlaytestRequest({
      jobId: JOB_ID,
      owner: "tester",
      inputDigest: INPUT_DIGEST,
      resultDigest: RESULT_DIGEST,
      source: "final",
      sessionSeed: SESSION_SEED,
      startIndex: 12,
      count: 25,
    });
    expect(JSON.parse(jobBody)).toEqual({
      owner: "tester",
      inputDigest: INPUT_DIGEST,
      resultDigest: RESULT_DIGEST,
      source: "final",
      sessionSeed: encodeSessionSeed(SESSION_SEED),
      startIndex: 12,
      count: 25,
    });
  });

  it("rejects out-of-bounds batch sizes, invalid rules, and malformed identities", () => {
    const baseNatural = {
      draft: "{}",
      mathHash: MATH_HASH,
      sessionSeed: SESSION_SEED,
      startIndex: 0,
      count: 1,
      rules: { stepLimit: 4096, cap: 5_000_000n },
    };
    expect(() =>
      serializeNaturalPlaytestRequest({ ...baseNatural, count: 0 }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({ ...baseNatural, count: 26 }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({
        ...baseNatural,
        startIndex: 0xffff_ffff,
        count: 2,
      }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({
        ...baseNatural,
        rules: { stepLimit: 4097, cap: null },
      }),
    ).toThrow(PlaytestEvidenceError);
    // Evaluator 8 drafts accept up to 16,384 steps and reject 16,385
    expect(
      JSON.parse(
        serializeNaturalPlaytestRequest({
          ...baseNatural,
          draft: { version: 1, evaluatorVersion: 8, id: "v8-demo" },
          rules: { stepLimit: 16_384, cap: null },
        }),
      ),
    ).toMatchObject({ rules: { stepLimit: 16_384, cap: null } });
    expect(() =>
      serializeNaturalPlaytestRequest({
        ...baseNatural,
        draft: { version: 1, evaluatorVersion: 8, id: "v8-demo" },
        rules: { stepLimit: 16_385, cap: null },
      }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({
        ...baseNatural,
        rules: { stepLimit: 100, cap: 0n },
      }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({ ...baseNatural, sessionSeed: "abcd" }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({ ...baseNatural, mathHash: "not-hex" }),
    ).toThrow(PlaytestEvidenceError);
    expect(() =>
      serializeNaturalPlaytestRequest({ ...baseNatural, draft: "not-json" }),
    ).toThrow(PlaytestEvidenceError);

    expect(() =>
      serializeJobPlaytestRequest({
        jobId: "short",
        owner: "tester",
        inputDigest: INPUT_DIGEST,
        resultDigest: RESULT_DIGEST,
        source: "natural",
        sessionSeed: SESSION_SEED,
        startIndex: 0,
        count: 1,
      }),
    ).toThrow(PlaytestEvidenceError);
  });
});

describe("natural playtest boundary decoder", () => {
  it("decodes valid seeded-v1 rounds through readPlayback", () => {
    const spin0Seed = makeSeedBytes(0x10);
    const spin1Seed = makeSeedBytes(0x20);
    const wire = {
      version: 1,
      source: "natural-draft",
      snapshotId: MATH_HASH,
      sessionSeed: encodeSessionSeed(SESSION_SEED),
      startIndex: 3,
      rounds: [
        {
          index: 3,
          seedTag: seedTagOf(spin0Seed),
          round: makeSeededRound({ seed: spin0Seed, total: "0" }),
          featureEntries: 0,
        },
        {
          index: 4,
          seedTag: seedTagOf(spin1Seed),
          round: makeSeededRound({
            seed: spin1Seed,
            total: "2000000",
            withFeature: true,
          }),
          featureEntries: 1,
        },
      ],
    };

    const batch = decodeNaturalPlaytestResponse(wire, {
      mathHash: MATH_HASH,
      sessionSeed: SESSION_SEED,
      startIndex: 3,
      count: 2,
      rules: { stepLimit: 4096, cap: 5_000_000n },
    });
    expect(batch.snapshotId).toBe(MATH_HASH);
    expect(batch.sessionSeed).toBe(SESSION_SEED);
    expect(batch.rounds).toHaveLength(2);
    expect(batch.rounds[0]?.payout).toBe(0n);
    expect(batch.rounds[0]?.playback.kind).toBe("natural");
    expect(batch.rounds[1]?.payout).toBe(2_000_000n);
    expect(batch.rounds[1]?.featureEntries).toBe(1);
    expect(batch.rounds[1]?.poolOutcome).toBeUndefined();
  });

  it("rejects mismatched mathHash, truncated rounds, seedTag tampering, and feature count mismatch", () => {
    const spinSeed = makeSeedBytes(0x33);
    const validWire = () => ({
      version: 1,
      source: "natural-draft",
      snapshotId: MATH_HASH,
      sessionSeed: encodeSessionSeed(SESSION_SEED),
      startIndex: 0,
      rounds: [
        {
          index: 0,
          seedTag: seedTagOf(spinSeed),
          round: makeSeededRound({ seed: spinSeed }),
          featureEntries: 0,
        },
      ],
    });
    const expected = {
      mathHash: MATH_HASH,
      sessionSeed: SESSION_SEED,
      startIndex: 0,
      count: 1,
      rules: { stepLimit: 4096, cap: 5_000_000n },
    };

    expect(() =>
      decodeNaturalPlaytestResponse(
        { ...validWire(), snapshotId: OTHER_HASH },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    expect(() =>
      decodeNaturalPlaytestResponse(
        {
          ...validWire(),
          rounds: [
            {
              index: 0,
              seedTag: seedTagOf(spinSeed),
              round: makeSeededRound({
                seed: spinSeed,
                snapshotId: OTHER_HASH,
              }),
              featureEntries: 0,
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    expect(() =>
      decodeNaturalPlaytestResponse(
        {
          ...validWire(),
          rounds: [
            {
              index: 0,
              seedTag: seedTagOf(spinSeed),
              round: makeSeededRound({ seed: spinSeed, truncated: true }),
              featureEntries: 0,
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    expect(() =>
      decodeNaturalPlaytestResponse(
        {
          ...validWire(),
          rounds: [
            {
              index: 0,
              seedTag: "deadbeef",
              round: makeSeededRound({ seed: spinSeed }),
              featureEntries: 0,
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    expect(() =>
      decodeNaturalPlaytestResponse(
        {
          ...validWire(),
          rounds: [
            {
              index: 0,
              seedTag: seedTagOf(spinSeed),
              round: makeSeededRound({ seed: spinSeed }),
              featureEntries: 2,
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);
  });
});

describe("job playtest boundary decoder", () => {
  it("decodes final pool rounds with poolOutcome provenance and rejects tampering", () => {
    const poolRoundSeed = makeSeedBytes(0x77);
    const wire = {
      version: 1,
      source: "final",
      inputDigest: INPUT_DIGEST,
      resultDigest: RESULT_DIGEST,
      sessionSeed: encodeSessionSeed(SESSION_SEED),
      startIndex: 0,
      rounds: [
        {
          index: 0,
          seedTag: "01234567",
          round: makeSeededRound({ seed: poolRoundSeed, total: "2000000" }),
          featureEntries: 0,
          poolOutcome: {
            ordinal: 42,
            payout: "2000000",
            bucketProbability: { numerator: "4", denominator: "9" },
          },
        },
      ],
    };

    const expected = {
      inputDigest: INPUT_DIGEST,
      resultDigest: RESULT_DIGEST,
      source: "final" as const,
      sessionSeed: SESSION_SEED,
      startIndex: 0,
      count: 1,
      expectedMathHash: MATH_HASH,
    };

    const decoded = decodeJobPlaytestResponse(wire, expected);
    expect(decoded.source).toBe("final");
    expect(decoded.rounds[0]?.playback.kind).toBe("weighted");
    expect(decoded.rounds[0]?.poolOutcome).toEqual({
      ordinal: 42,
      payout: 2_000_000n,
      bucketProbability: { numerator: 4n, denominator: 9n },
    });

    // Reject stale digest
    expect(() =>
      decodeJobPlaytestResponse(
        { ...wire, resultDigest: OTHER_HASH },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    // Reject missing poolOutcome on final source
    expect(() =>
      decodeJobPlaytestResponse(
        {
          ...wire,
          rounds: [
            {
              index: 0,
              seedTag: "01234567",
              round: makeSeededRound({ seed: poolRoundSeed, total: "2000000" }),
              featureEntries: 0,
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    // Reject payout disagreement between poolOutcome and round total
    expect(() =>
      decodeJobPlaytestResponse(
        {
          ...wire,
          rounds: [
            {
              ...wire.rounds[0],
              poolOutcome: {
                ordinal: 42,
                payout: "1000000",
                bucketProbability: { numerator: "4", denominator: "9" },
              },
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    // Reject invalid bucketProbability (> 1 or 0)
    expect(() =>
      decodeJobPlaytestResponse(
        {
          ...wire,
          rounds: [
            {
              ...wire.rounds[0],
              poolOutcome: {
                ordinal: 42,
                payout: "2000000",
                bucketProbability: { numerator: "10", denominator: "9" },
              },
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);

    // Reject pool-excluded round in Final Pool
    expect(() =>
      decodeJobPlaytestResponse(
        {
          ...wire,
          rounds: [
            {
              index: 0,
              seedTag: "01234567",
              round: makeSeededRound({
                seed: poolRoundSeed,
                total: "6000000",
                cap: "5000000",
                maximumReturn: {
                  policy: { version: 1, kind: "pool-exclusion" },
                  rawAward: "6000000",
                  creditedAward: "6000000",
                  poolEligible: false,
                },
              }),
              featureEntries: 0,
              poolOutcome: {
                ordinal: 42,
                payout: "6000000",
                bucketProbability: { numerator: "1", denominator: "9" },
              },
            },
          ],
        },
        expected,
      ),
    ).toThrow(PlaytestEvidenceError);
  });
});

describe("playtest HTTP transport", () => {
  it("supports AbortSignal cancellation and maps 422 errors on natural playtest", async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "round_step_limit",
            message: "The round did not complete within its step budget.",
            path: "round",
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );

    const req = {
      draft: JSON.stringify({ version: 1 }),
      mathHash: MATH_HASH,
      sessionSeed: SESSION_SEED,
      startIndex: 0,
      count: 1,
      rules: { stepLimit: 100, cap: null },
    };

    await expect(
      fetchNaturalPlaytest(req, controller.signal),
    ).rejects.toMatchObject({
      name: "Error",
      status: 422,
      code: "round_step_limit",
      resource: "round",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/studio/playtest/natural",
      expect.objectContaining({
        method: "POST",
        signal: controller.signal,
      }),
    );

    // Verify PlaytestRequestError instance
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: "grid_repeat_limit", message: "Repeat limit." },
        }),
        { status: 422 },
      ),
    );
    await expect(
      fetchNaturalPlaytest(req, controller.signal),
    ).rejects.toBeInstanceOf(PlaytestRequestError);
  });

  it("verifies owner session after job playtest response", async () => {
    const spinSeed = makeSeedBytes(0x55);
    const controller = new AbortController();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            version: 1,
            source: "natural",
            inputDigest: INPUT_DIGEST,
            resultDigest: RESULT_DIGEST,
            sessionSeed: encodeSessionSeed(SESSION_SEED),
            startIndex: 0,
            rounds: [
              {
                index: 0,
                seedTag: seedTagOf(spinSeed),
                round: makeSeededRound({ seed: spinSeed, total: "2000000" }),
                featureEntries: 0,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ username: "tester", role: "member" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const batch = await fetchJobPlaytest(
      {
        jobId: JOB_ID,
        owner: "tester",
        inputDigest: INPUT_DIGEST,
        resultDigest: RESULT_DIGEST,
        source: "natural",
        sessionSeed: SESSION_SEED,
        startIndex: 0,
        count: 1,
      },
      controller.signal,
    );
    expect(batch.rounds).toHaveLength(1);
    expect(batch.rounds[0]?.payout).toBe(2_000_000n);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/generation/jobs/${JOB_ID}/playtest`,
      expect.objectContaining({ method: "POST", signal: controller.signal }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/auth/me",
      expect.objectContaining({ signal: controller.signal }),
    );
  });
});
