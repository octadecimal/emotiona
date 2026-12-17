import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import {
  GenerationEvidenceError,
  readGenerationInput,
  submitGeneration,
} from "./client";

afterEach(() => vi.unstubAllGlobals());

it.each([false, true])(
  "reports invalid JSON in a generation input (verify bytes: %s)",
  async (verifyBytes) => {
    const body = '{"driver":';
    const digest = createHash("sha256").update(body).digest("hex");
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(body, { headers: { ETag: `"${digest}"` } }),
        ),
    );
    await expect(
      readGenerationInput(
        "a".repeat(32),
        new AbortController().signal,
        verifyBytes,
      ),
    ).rejects.toBeInstanceOf(GenerationEvidenceError);
  },
);

it("serializes ephemeral only when true on generation job submissions", async () => {
  const id = "b".repeat(32);
  const hash = "c".repeat(64);
  const fetchMock = vi.fn<
    (url: string, init?: RequestInit) => Promise<Response>
  >(() =>
    Promise.resolve(
      Response.json({
        id,
        state: "queued",
        cursor: 0,
        seedCount: 64,
        inputDigest: hash,
        snapshotHash: hash,
        expiresAt: null,
        failure: null,
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const base = {
    owner: "test",
    id,
    draft: { version: 1 },
    plan: { cap: "2000000" },
    settings: {
      seedPrefix: Array<number>(24).fill(0),
      seedBudget: 64,
      maxRetained: 64,
      evidenceSeeds: 0,
      enumerationLimit: 1,
    },
  };

  await submitGeneration(base, new AbortController().signal);
  await submitGeneration(
    { ...base, ephemeral: false },
    new AbortController().signal,
  );
  await submitGeneration(
    { ...base, ephemeral: true },
    new AbortController().signal,
  );

  const bodies = fetchMock.mock.calls.map(([, init]) => {
    if (typeof init?.body !== "string") throw new Error("Missing body");
    return JSON.parse(init.body) as Record<string, unknown>;
  });
  expect(bodies[0]).not.toHaveProperty("ephemeral");
  expect(bodies[1]).not.toHaveProperty("ephemeral");
  expect(bodies[2]?.ephemeral).toBe(true);
});
