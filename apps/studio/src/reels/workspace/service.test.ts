import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import examples from "../../../../../docs/reel-strips/v3/examples.json";
import { readReelRunSpec } from "../draft/wire";
import { reelChanges } from "./comparison";
import { createReelWorkspaceClient } from "./service";

function exchange(name: string) {
  const entry = examples.find((example) => example.name === name);
  if (!entry || !("body" in entry.request))
    throw new Error("Missing documented exchange " + name);
  return { request: entry.request.body, response: entry.response.body };
}

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

it("verifies the documented sampled omission, empty, filled and short traces", async () => {
  for (const [name, retained, returnKey] of [
    ["sampled-run-new-key", 0, "1/1"],
    ["starter-zero-budget", 0, "0/1"],
    ["starter-recovery", 4, "2/1"],
    ["starter-shortfall", 3, "2/1"],
  ] as const) {
    const example = exchange(name);
    const client = createReelWorkspaceClient(() =>
      Promise.resolve(Response.json(example.response)),
    );
    const run = await client.generate(
      readReelRunSpec(example.request),
      new AbortController().signal,
    );
    expect(run.shuffledSeedIds).toHaveLength(retained);
    expect(run.run.keys).toContain(returnKey);
  }
});

it("rejects a plausible but incorrect initial shuffle", async () => {
  const example = exchange("starter-recovery");
  const response = {
    ...example.response,
    shuffledSeeds: "AAAAEwAAABEAAAASAAAAFA==",
  };
  const client = createReelWorkspaceClient(() =>
    Promise.resolve(Response.json(response)),
  );
  await expect(
    client.generate(
      readReelRunSpec(example.request),
      new AbortController().signal,
    ),
  ).rejects.toThrow("shuffled earliest retained seeds");
});

it("rejects duplicate fields and noncanonical packed padding on run responses", async () => {
  const example = exchange("starter-recovery");
  const spec = readReelRunSpec(example.request);
  const duplicate =
    '{"drawKeys":"",' + JSON.stringify(example.response).slice(1);
  const corrupted = JSON.stringify({
    ...example.response,
    drawKeys: "AAAABAAAAAQABAAFAAAAAR==",
  });
  for (const [body, message] of [
    [duplicate, /unique/iu],
    [corrupted, /canonical padded/iu],
  ] as const) {
    const client = createReelWorkspaceClient(() =>
      Promise.resolve(
        new Response(body, { headers: { "Content-Type": "application/json" } }),
      ),
    );
    await expect(
      client.generate(spec, new AbortController().signal),
    ).rejects.toThrow(message);
  }
});

it("distinguishes a label change from reordered stops, replacement, resize and rule changes", () => {
  const baseline = readReelRunSpec(exchange("starter-plan").request).model;
  const labeled = {
    ...baseline,
    symbols: baseline.symbols.map((symbol) =>
      symbol.id === "A" ? { ...symbol, name: "Cherry" } : symbol,
    ),
  };
  expect(reelChanges(labeled, baseline)).toEqual([
    "Label changed from A to Cherry.",
  ]);
  const active = readReelRunSpec({
    ...exchange("starter-plan").request,
    model: {
      ...baseline,
      rows: 4,
      strips: [
        [0, 1, 0, 1, 0, 1],
        [0, 0, 0, 1, 0, 1],
        [0, 0, 1, 1, 0, 1, 0],
        ...baseline.strips.slice(3),
      ],
      rules: { mode: "any" },
    },
  }).model;
  expect(reelChanges(active, baseline)).toEqual([
    "Grid resized from 5×3 to 5×4.",
    "Rules changed from Lines from both edges · 1–1–1–1–1, 2–2–2–2–2, 3–3–3–3–3 to Any Pays.",
    "Reel 1 reordered at stops 1 (A → B), 2 (B → A).",
    "Reel 2 replaced symbols at stops 2 (B → A).",
    "Reel 3 resized from 6 to 7 stops.",
  ]);
});

it("rejects a replay bundle from another game before dispatch", async () => {
  const example = exchange("replay-starter-recovery");
  const transport = vi.fn<typeof import("./service").postReelWorkspace>();
  const client = createReelWorkspaceClient(transport);
  await expect(
    client.replay(
      JSON.stringify(example.request),
      "27ddae0b-c502-422c-9484-b71121e05729",
      new AbortController().signal,
    ),
  ).rejects.toThrow("open game");
  expect(transport).not.toHaveBeenCalled();
});

it("exposes the saved submission shape and preserves the first fit basis on chained replay", async () => {
  const example = exchange("replay-chained-variant");
  const raw = JSON.stringify(example.request);
  const transport = vi.fn(() =>
    Promise.resolve(Response.json(example.response)),
  );
  const client = createReelWorkspaceClient(transport);
  const { submitted, edit, swaps } = await client.replay(
    raw,
    "e9afced4-6168-4db7-96fc-a2fe3811ab33",
    new AbortController().signal,
  );
  expect(transport).toHaveBeenCalledWith(
    "replay",
    raw,
    expect.any(AbortSignal),
  );
  expect(submitted).toHaveProperty(
    "shuffledSeedIds",
    Uint32Array.of(1, 4, 5, 3),
  );
  expect(edit).toHaveProperty("shuffledSeeds", [1, 4, 5, 3]);
  expect(swaps).toEqual([]);
  expect(submitted.spec.fitBasis).toEqual({
    strips: [
      [0, 0, 1, 1],
      [0, 0, 1, 1],
      [0, 0, 1, 1],
    ],
    quotaMode: "fitted",
    quotas: [
      { key: "0/1", count: 0 },
      { key: "1/1", count: 4 },
    ],
  });
  expect(submitted.spec.fitBasis?.strips).not.toEqual(
    submitted.spec.model.strips,
  );
});
