import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { GenerationEvidenceError, readGenerationInput } from "./client";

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
