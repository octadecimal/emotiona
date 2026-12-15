import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import examples from "../../../../docs/symbol-model/v2/examples.json";
import vectors from "../../../../docs/symbol-model/v2/vectors.json";
import {
  createSymbolClient,
  createSymbolDraft,
  createSymbolSession,
  decodeSymbolForecast,
  decodeSymbolPlan,
  decodeSymbolRun,
  decodeSymbolServiceError,
  formatDecimalUnits,
  formatFraction,
  parseDecimalUnits,
  parseFraction,
  parseSymbolForecastRequest,
  parseSymbolRunSpec,
  parseUnsignedDecimal,
  prepareSymbolForecast,
  prepareSymbolPlan,
  symbolKeySupport,
  symbolTiersAffectedByGrid,
  SymbolServiceError,
} from "./index";
import type { SymbolTransport } from "./index";
import { rawAwardForKey, inspectSymbolModel } from "./model";
import { decodePackedBytes } from "./results";
import {
  checkSymbolSchema,
  MAX_SYMBOL_BUNDLE_BYTES,
  MAX_SYMBOL_REQUEST_BYTES,
  MAX_SYMBOL_RESPONSE_BYTES,
  parseSymbolJson,
  readSymbolShape,
} from "./wire";

interface Exchange {
  readonly name: string;
  readonly request: {
    readonly path: string;
    readonly body?: unknown;
    readonly rawBody?: string;
    readonly contentType?: string;
  };
  readonly response: { readonly status: number; readonly body: unknown };
}

const exchanges: readonly Exchange[] = examples;
const fixture = (name: string) => {
  const exchange = exchanges.find((example) => example.name === name);
  if (!exchange) throw new Error("Missing fixture " + name);
  return exchange;
};

const v1 = "urn:emotiona:solar-ridge:service:v1#/$defs/";
const v2 = "urn:emotiona:symbol-model:service:v2#/$defs/";
const schemaForRoute = new Map([
  ["forecast", ["ForecastRequest", "Forecast"]],
  ["plan", ["RunSpec", "Plan"]],
  ["runs", ["RunSpec", "Run"]],
  ["detail", ["DetailRequest", "Detail"]],
  ["swaps", ["SwapRequest", "SwapResult"]],
  ["search", ["RunSpec", "Search"]],
  ["compare", ["CompareRequest", "Compare"]],
  ["export", ["ExportRequest", "Bundle"]],
  ["replay", ["Bundle", "ReplayResult"]],
] as const);
const rejectedShape = new Set([
  "unknown-engine-version",
  "unsupported-bundle",
  "empty-pool",
  "unknown-model-field",
]);

function wire(value: unknown): string {
  return JSON.stringify(value);
}

function response(
  value: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json");
  return new Response(wire(value), { status, headers });
}

function planFixture(name: string) {
  const exchange = fixture(name);
  const spec = parseSymbolRunSpec(wire(exchange.request.body));
  const plan = readSymbolShape("Plan", exchange.response.body);
  return { spec, plan };
}

function runFixture(name: string) {
  const exchange = fixture(name);
  const spec = parseSymbolRunSpec(wire(exchange.request.body));
  const run = readSymbolShape("Run", exchange.response.body);
  return { spec, run };
}

describe("shared wire contract", () => {
  it("validates overlapping detail and keeps an unseen key out of the plan", async () => {
    const { spec, run } = runFixture("sampled-run-with-unseen-key");
    const submitted = { spec, ...decodeSymbolRun(wire(run), spec, run.plan) };
    const detail = fixture("detail-shared-winning-lines");
    const signal = new AbortController().signal;
    const expected = readSymbolShape("Detail", detail.response.body);
    const client = createSymbolClient((path, body, receivedSignal) => {
      expect(path).toBe("/api/v2/detail");
      expect(receivedSignal).toBe(signal);
      expect(JSON.parse(body)).toEqual(detail.request.body);
      return Promise.resolve(response(expected));
    });
    const received = await client.detail(submitted, 513_576, signal);
    expect(received).toEqual(expected);
    expect(received.awards.map(({ cells }) => cells[0])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(run.plan.quotas.map(({ key }) => key)).not.toContain(received.key);
    for (const invalid of [
      { ...expected, seed: 513_575 },
      { ...expected, key: "2/2" },
      { ...expected, awards: [expected.awards[0]!, expected.awards[0]!] },
    ]) {
      const client = createSymbolClient(() =>
        Promise.resolve(response(invalid)),
      );
      await expect(
        client.detail(submitted, 513_576, signal),
      ).rejects.toMatchObject({
        code: "invalid_response",
      });
    }
  });

  it("verifies shuffled slots, sends full history, and restores the untouched run after Undo", async () => {
    const { spec, run } = runFixture("complete-with-later-discards");
    const submitted = { spec, ...decodeSymbolRun(wire(run), spec, run.plan) };
    const swaps = [{ retainedSeed: 1, replacementSeed: 8 }];
    const edit = fixture("same-key-swap");
    const undo = fixture("undo-swaps");
    const replies = [edit, undo];
    const signal = new AbortController().signal;
    const client = createSymbolClient((path, body) => {
      const exchange = replies.shift()!;
      expect(path).toBe("/api/v2/swaps");
      expect(JSON.parse(body)).toEqual(exchange.request.body);
      return Promise.resolve(response(exchange.response.body));
    });
    await expect(client.swap(submitted, swaps, signal)).resolves.toEqual({
      shuffledSeeds: [0, 8, 2, 29],
      fingerprint:
        "f9a89a6096f72d51b6a8df447d3e633c2d3eb6f4b43a57662d15e8d36aea2d56",
    });
    await expect(client.swap(submitted, [], signal)).resolves.toEqual({
      shuffledSeeds: [0, 1, 2, 29],
      fingerprint:
        "63cb6a2b80985a63bb57cef2d403d9ee1b58de5c2bdf9bfb3dcdc17e00ab9479",
    });
    expect(Array.from(submitted.shuffledSeedIds)).toEqual([0, 1, 2, 29]);
    const wrongOrder = createSymbolClient(() =>
      Promise.resolve(response(undo.response.body)),
    );
    await expect(
      wrongOrder.swap(submitted, swaps, signal),
    ).rejects.toMatchObject({
      path: "/shuffledSeeds",
    });
  });

  it.each(exchanges)("$name", (exchange) => {
    const { request, response: recorded } = exchange;
    const operation = request.path.split("/").at(-1);
    const definitions = Array.from(schemaForRoute).find(
      ([route]) => route === operation,
    )?.[1];
    if (request.rawBody !== undefined) {
      expect(() =>
        parseSymbolJson(request.rawBody ?? "", MAX_SYMBOL_REQUEST_BYTES),
      ).toThrow();
    } else if (definitions) {
      const body = parseSymbolJson(
        wire(request.body),
        operation === "replay"
          ? MAX_SYMBOL_BUNDLE_BYTES
          : MAX_SYMBOL_REQUEST_BYTES,
        operation === "compare",
      );
      expect(checkSymbolSchema(v2 + definitions[0], body)).toBe(
        !rejectedShape.has(exchange.name),
      );
    }

    if (recorded.status !== 200) {
      const error = decodeSymbolServiceError(
        recorded.status,
        wire(recorded.body),
      );
      expect(error.problem).toEqual(
        readSymbolShape("ErrorResponse", recorded.body).error,
      );
      return;
    }

    expect(definitions).toBeDefined();
    expect(checkSymbolSchema(v2 + definitions?.[1], recorded.body)).toBe(true);
    if (operation === "forecast") {
      const submitted = parseSymbolForecastRequest(wire(request.body));
      expect(decodeSymbolForecast(wire(recorded.body), submitted)).toEqual(
        recorded.body,
      );
    }
    if (operation === "plan") {
      const submitted = parseSymbolRunSpec(wire(request.body));
      expect(decodeSymbolPlan(wire(recorded.body), submitted)).toEqual(
        recorded.body,
      );
    }
    if (operation === "runs") {
      const { spec, run } = runFixture(exchange.name);
      expect(decodeSymbolRun(wire(recorded.body), spec, run.plan).run).toEqual(
        recorded.body,
      );
    }
  });

  it("registers both versions by ID and only permits noninteger tokens in the v1 comparison side", () => {
    const { request } = fixture("compare-symbol-and-fixed");
    const parsed = parseSymbolJson(
      wire(request.body),
      MAX_SYMBOL_REQUEST_BYTES,
      true,
    );
    expect(checkSymbolSchema(v2 + "CompareRequest", parsed)).toBe(true);
    expect(typeof parsed).toBe("object");
    if (!parsed || typeof parsed !== "object" || !("baseline" in parsed))
      throw new Error("Missing mixed-version baseline");
    const { baseline } = parsed;
    if (!baseline || typeof baseline !== "object" || !("spec" in baseline))
      throw new Error("Missing mixed-version spec");
    expect(checkSymbolSchema(v1 + "RunSpec", baseline.spec)).toBe(true);
    expect(checkSymbolSchema(v2 + "RunSpec", baseline.spec)).toBe(false);
    expect(() => parseSymbolRunSpec(wire(baseline.spec))).toThrow();
    const mixed = wire(parsed).replace(
      /"rtpPercent":\d+(?:\.\d+)?/u,
      '"rtpPercent":96.5',
    );
    expect(mixed).toContain('"rtpPercent":96.5');
    expect(
      checkSymbolSchema(
        v2 + "CompareRequest",
        parseSymbolJson(mixed, MAX_SYMBOL_REQUEST_BYTES, true),
      ),
    ).toBe(true);
    const swapped = mixed.replace('"apiVersion":1', '"apiVersion":2');
    expect(() =>
      parseSymbolJson(swapped, MAX_SYMBOL_REQUEST_BYTES, true),
    ).toThrow();
  });

  it("uses the ordinary recheck estimate instead of the search-stream estimate", () => {
    const { response: sampled } = fixture("sampled-search-recheck");
    const search = sampled.body as {
      trials: readonly {
        index: number;
        estimate: { estimatedDraws: string; score: string } | null;
      }[];
      finalists: readonly {
        index: number;
        estimate: { estimatedDraws: string; score: string } | null;
      }[];
      selected: {
        index: number;
        estimate: { estimatedDraws: string; score: string };
        spec: unknown;
      };
    };
    const trial = search.trials.find(({ index }) => index === 1)?.estimate;
    const finalist = search.finalists.find(
      ({ index }) => index === 1,
    )?.estimate;
    expect(trial).toMatchObject({ estimatedDraws: "317", score: "79/12500" });
    expect(search.selected.index).toBe(1);
    expect(finalist).toMatchObject({
      estimatedDraws: "259",
      score: "387/50000",
    });
    expect(search.selected.estimate).toEqual(finalist);
    const submitted = parseSymbolRunSpec(wire(search.selected.spec));
    const score = parseFraction(search.selected.estimate.score);
    expect(
      (BigInt(submitted.poolSize) * score.denominator + score.numerator - 1n) /
        score.numerator,
    ).toBe(259n);
  });

  it.each([
    ['{"a":1,"\\u0061":2}', "unique"],
    ['{"a":[{"b":"\\uD800"}]}', "Unicode"],
    ['{"a":1e0}', "integer token"],
    ['{"a":1.0}', "integer token"],
    ['{"a":1} {"b":2}', "well-formed"],
  ])("rejects raw JSON %s", (raw, note) => {
    expect(() => parseSymbolJson(raw, MAX_SYMBOL_REQUEST_BYTES)).toThrow(note);
  });

  it("rejects malformed UTF-8 and counts actual UTF-8 bytes", () => {
    expect(() =>
      parseSymbolJson(new Uint8Array([34, 0xc0, 0x80, 34]), 8),
    ).toThrow("UTF-8");
    expect(() => parseSymbolJson('"é"', 3)).toThrow("byte limit");
    expect(parseSymbolJson('"é"', 4)).toBe("é");
  });

  it("rejects caller thresholds, probabilities and embedded wrong versions", () => {
    const { spec } = planFixture("fair-line-plan");
    expect(() =>
      parseSymbolRunSpec(wire({ ...spec, thresholds: [] })),
    ).toThrow();
    expect(() =>
      parseSymbolRunSpec(
        wire({
          ...spec,
          model: {
            ...spec.model,
            symbols: spec.model.symbols.map((symbol) => ({
              ...symbol,
              probability: 0,
            })),
          },
        }),
      ),
    ).toThrow();
    expect(() =>
      parseSymbolRunSpec(
        wire({ ...spec, versions: { ...spec.versions, api: 1 } }),
      ),
    ).toThrow();
    expect(() => decodeSymbolForecast(wire(spec), spec)).toThrow();
  });
});

describe("exact values and vectors", () => {
  it("preserves exact rational keys beyond the JSON integer range", () => {
    expect(parseFraction("9007199254740993/2")).toEqual({
      numerator: 9007199254740993n,
      denominator: 2n,
    });
    expect(formatFraction(parseFraction("-9007199254740993/2"))).toBe(
      "-9007199254740993/2",
    );
    expect(() => parseFraction("2/4")).toThrow("reduced");
    expect(() => parseFraction("0/2")).toThrow("reduced");
    expect(() => parseUnsignedDecimal("0".repeat(1000))).toThrow();
    expect(parseDecimalUnits("1,50", 2, 10000, ",")).toBe(150);
    expect(formatDecimalUnits(150, 2, ",")).toBe("1,5");
    expect(() => parseDecimalUnits("1.234", 2, 10000)).toThrow();
    expect(() => parseDecimalUnits("1,234.56", 2, 100000000, ",")).toThrow();
    const { spec, plan } = planFixture("large-exact-supply-estimate");
    const verified = decodeSymbolPlan(wire(plan), spec);
    expect(parseUnsignedDecimal(verified.estimatedDraws)).toBe(
      1000600150020001500060001n,
    );
  });

  it.each(vectors.starters)("$name starter", ({ spec, plan, witness }) => {
    const submitted = parseSymbolRunSpec(wire(spec));
    expect(decodeSymbolPlan(wire(plan), submitted)).toEqual(plan);
    expect(witness).toEqual(plan.quotas.filter(({ count }) => count > 0));
  });

  it.each(vectors.digests)("SHA-256 domain $domain seed $seed", (vector) => {
    const input = Buffer.alloc(32);
    input.write("emotiona-grid-v", "ascii");
    input[15] = 1;
    input[16] = vector.domain;
    input.writeBigUInt64BE(parseUnsignedDecimal(vector.seed, "", 64), 17);
    input.writeUInt32BE(vector.block, 25);
    input.writeUIntBE(vector.attempt, 29, 3);
    expect(createHash("sha256").update(input).digest("hex")).toBe(
      vector.sha256,
    );
  });

  it.each(vectors.tickets)(
    "ticket weight $weight after attempt $attempt",
    (vector) => {
      const width = 1n << 64n;
      const weight = BigInt(vector.weight);
      const products = vector.words
        .slice(0, 8)
        .map((word) => parseUnsignedDecimal(word, "", 64) * weight);
      const attempt = products.findIndex(
        (product) => product % width >= width % weight,
      );
      if ("error" in vector) {
        expect(vector.error).toBe("retry_exhausted");
        expect(attempt).toBe(-1);
        return;
      }
      expect(attempt).toBe(vector.attempt);
      const accepted = products[attempt];
      expect(accepted === undefined ? null : Number(accepted / width)).toBe(
        vector.ticket,
      );
    },
  );

  it.each(vectors.grids)(
    "validates grid vector domain $domain seed $seed",
    (vector) => {
      const { spec } = planFixture("fair-line-plan");
      const submitted = parseSymbolForecastRequest(
        wire({ versions: spec.versions, model: vector.model }),
      );
      const facts = inspectSymbolModel(submitted.model);
      const ids = new Set(submitted.model.symbols.map(({ id }) => id));
      expect(vector.cells).toHaveLength(facts.cells);
      expect(vector.cells.every((id) => ids.has(id))).toBe(true);
      expect(rawAwardForKey(vector.key, facts, "/key")).toBeGreaterThanOrEqual(
        0n,
      );
    },
  );
});

describe("single-field corruption", () => {
  it("rejects a plausible but fabricated estimated marginal RTP", () => {
    const { spec, run } = runFixture("sampled-run-with-unseen-key");
    expect(() =>
      decodeSymbolForecast(
        wire({ ...run.plan.forecast, expectedRtp: "1/1" }),
        spec,
      ),
    ).toThrow();
  });

  it("rejects an otherwise valid forecast from a changed award model", () => {
    const { spec, run } = runFixture("sampled-run-with-unseen-key");
    const model = {
      ...spec.model,
      symbols: spec.model.symbols.map((symbol) =>
        symbol.id === "a"
          ? { ...symbol, tiers: [{ count: 3, award: 50 }] }
          : symbol,
      ),
    };
    expect(() =>
      decodeSymbolForecast(wire(run.plan.forecast), { ...spec, model }),
    ).toThrow();
  });

  it("rejects a duplicate symbol ID independent of ordering and names", () => {
    const { spec } = planFixture("fair-line-plan");
    const symbols = spec.model.symbols.map((symbol) => ({
      ...symbol,
      id: "constructor",
    }));
    expect(() =>
      parseSymbolRunSpec(wire({ ...spec, model: { ...spec.model, symbols } })),
    ).toThrow("unique symbol ID");
  });

  it("rejects an unobserved run-only key after decoding the big-endian trace", () => {
    const { spec, run } = runFixture("sampled-run-with-unseen-key");
    const decoded = decodeSymbolRun(wire(run), spec, run.plan);
    expect(Array.from(decoded.drawKeyIndices)).toEqual([0, 2, 0]);
    expect(Array.from(decoded.shuffledSeedIds)).toEqual([513575]);
    expect(symbolKeySupport(run.plan.forecast, "1/1")).toBe("unseen");
    expect(() =>
      decodeSymbolRun(wire({ ...run, drawKeys: "AAAAAAAA" }), spec, run.plan),
    ).toThrow("Run-only keys");
  });

  it("rejects fabricated counts, reordered IDs, wrong indices and fill positions", () => {
    const { spec, run } = runFixture("complete-with-later-discards");
    const verified = decodeSymbolRun(wire(run), spec, run.plan);
    expect(verified.drawKeyIndices).toHaveLength(36);
    expect(run.lastFillAt).toBe(30);
    const ids = Buffer.from(run.shuffledSeeds, "base64");
    const duplicates = Buffer.from(ids);
    ids.copy(duplicates, 4, 0, 4);
    const reordered = Buffer.from(ids);
    ids.copy(reordered, 4, 0, 4);
    ids.copy(reordered, 0, 4, 8);
    const invalidTrace = Buffer.from(run.drawKeys, "base64");
    invalidTrace.writeUInt16BE(1024);
    expect(() =>
      decodeSymbolRun(
        wire({ ...run, candidates: { ...run.candidates, count: 35 } }),
        spec,
        run.plan,
      ),
    ).toThrow("Candidate metrics");
    expect(() =>
      decodeSymbolRun(
        wire({ ...run, shuffledSeeds: duplicates.toString("base64") }),
        spec,
        run.plan,
      ),
    ).toThrow("Retained IDs");
    expect(() =>
      decodeSymbolRun(
        wire({ ...run, shuffledSeeds: reordered.toString("base64") }),
        spec,
        run.plan,
      ),
    ).toThrow("Retained IDs");
    expect(() =>
      decodeSymbolRun(
        wire({ ...run, drawKeys: invalidTrace.toString("base64") }),
        spec,
        run.plan,
      ),
    ).toThrow("outside");
    expect(() =>
      decodeSymbolRun(wire({ ...run, lastFillAt: 31 }), spec, run.plan),
    ).toThrow("Overall fill");
  });

  it("rejects nonzero pad bits and alternate base64 spellings", () => {
    expect(decodePackedBytes("AAE=", 2, "").getUint16(0)).toBe(1);
    expect(() => decodePackedBytes("AAF=", 2, "")).toThrow("canonical");
    expect(() => decodePackedBytes("AAE", 2, "")).toThrow("encoded length");
    expect(() => decodePackedBytes("AAE\n", 2, "")).toThrow("canonical");
  });

  it("rejects method, ordering, support and supply tampering", () => {
    const { spec, plan } = planFixture("fair-line-plan");
    const entries = plan.forecast.entries;
    expect(() =>
      decodeSymbolForecast(
        wire({
          ...plan.forecast,
          method: "estimated",
          sampleSize: 100000,
          denominator: "100000",
        }),
        spec,
      ),
    ).toThrow("work cutoff");
    expect(() =>
      decodeSymbolForecast(
        wire({ ...plan.forecast, entries: [...entries].reverse() }),
        spec,
      ),
    ).toThrow("ascending");
    expect(() =>
      decodeSymbolPlan(wire({ ...plan, estimatedDraws: "9" }), spec),
    ).toThrow("ceiling");
    expect(symbolKeySupport(plan.forecast, "2/1")).toBe("impossible");
    const first = plan.quotas[0];
    expect(() =>
      parseSymbolRunSpec(
        wire({ ...spec, quotas: { mode: "explicit", counts: [first] } }),
      ),
    ).toThrow("total");
    expect(() =>
      parseSymbolRunSpec(wire(fixture("seed-range-overflow").request.body)),
    ).toThrow("seed range");
    expect(() =>
      parseSymbolForecastRequest(
        wire(fixture("key-bound-overflow").request.body),
      ),
    ).toThrow("key bound");
  });
});

describe("authoring and supersession", () => {
  it("preserves invalid drafts and dormant payline tiers while forecasting valid active rules", () => {
    const { spec } = planFixture("fair-line-plan");
    const draft = createSymbolDraft(spec, ",");
    const invalidTargets = { ...draft, rtp: "1.2.3" };
    expect(prepareSymbolForecast(invalidTargets).valid).toBe(true);
    expect(prepareSymbolPlan(invalidTargets)).toMatchObject({
      valid: false,
      issue: { path: "/rtpMicros" },
    });
    expect(invalidTargets.rtp).toBe("1.2.3");

    const invalidPaths = {
      ...draft,
      mode: "any-pays" as const,
      paylines: { ...draft.paylines, dimensions: { columns: 2, rows: 3 } },
      symbols: draft.symbols.map((symbol) => ({
        ...symbol,
        tiers: {
          ...symbol.tiers,
          "any-pays": [{ id: symbol.id + "-any", count: "3", award: "1,5" }],
        },
      })),
    };
    expect(symbolTiersAffectedByGrid(invalidPaths)).toEqual([
      "a-lines-3",
      "b-lines-3",
    ]);
    const anyForecast = prepareSymbolForecast(invalidPaths, ",");
    expect(anyForecast).toMatchObject({
      valid: true,
      value: {
        model: {
          rules: { mode: "any" },
          symbols: [{ tiers: [{ award: 150 }] }, { tiers: [{ award: 150 }] }],
        },
      },
    });
    expect(
      prepareSymbolForecast({ ...invalidPaths, mode: "lines" }, ",").valid,
    ).toBe(false);
    expect(prepareSymbolPlan(createSymbolDraft(spec))).toEqual({
      valid: true,
      value: spec,
    });
    expect(
      prepareSymbolForecast({
        ...draft,
        paylines: { ...draft.paylines, direction: "right-to-left" },
      }),
    ).toMatchObject({
      valid: true,
      value: { model: { rules: { direction: "right", paths: [[0, 0, 0]] } } },
    });
  });

  it("does not submit invalid edits and discards late responses after edit, reversion, supersession or game switch", async () => {
    const { spec, plan } = planFixture("fair-line-plan");
    const requests: {
      path: string;
      serialized: string;
      signal: AbortSignal;
      resolve: (value: Response) => void;
    }[] = [];
    const transport: SymbolTransport = (path, serialized, signal) =>
      new Promise((resolve) => {
        requests.push({ path, serialized, signal, resolve });
      });
    const original = createSymbolDraft(spec);
    const session = createSymbolSession(
      createSymbolClient(transport),
      "first-game",
      original,
    );
    expect(requests).toHaveLength(0);
    session.edit({ ...original, poolSize: "not a pool" });
    await expect(session.requestPlan()).rejects.toMatchObject({
      path: "/poolSize",
    });
    expect(requests).toHaveLength(0);

    const oldForecast = session.requestForecast();
    const pending = requests.at(-1);
    session.edit(original);
    const oldPlan = session.requestPlan();
    const firstPlan = requests.at(-1);
    session.edit({ ...original, seed: "1" });
    session.edit(original);
    const superseded = session.requestPlan();
    const secondPlan = requests.at(-1);
    const current = session.requestPlan();
    const latest = requests.at(-1);
    expect(pending?.signal.aborted).toBe(true);
    expect(firstPlan?.signal.aborted).toBe(true);
    expect(secondPlan?.signal.aborted).toBe(true);
    expect(parseSymbolRunSpec(latest?.serialized ?? "")).toEqual(spec);
    latest?.resolve(response(plan));
    await expect(current).resolves.toEqual({ spec, plan });

    firstPlan?.resolve(response(plan));
    secondPlan?.resolve(response(plan));
    pending?.resolve(response(plan.forecast));
    await expect(oldForecast).resolves.toBeNull();
    await expect(oldPlan).resolves.toBeNull();
    await expect(superseded).resolves.toBeNull();

    const generation = session.generate();
    const genRequest = requests.at(-1);
    expect(genRequest?.path).toBe("/api/v2/runs");
    session.reset("another-game", original);
    genRequest?.resolve(
      response(runFixture("complete-with-later-discards").run),
    );
    await expect(generation).resolves.toBeNull();
    expect(session.getSnapshot()).toMatchObject({
      gameId: "another-game",
      plan: null,
      run: null,
      pending: null,
    });
  });

  it("freezes submitted snapshots and rejects a run from a different displayed plan", async () => {
    const { spec, plan } = planFixture("fair-line-plan");
    const otherRun = runFixture("short-run").run;
    const client = createSymbolClient((path) =>
      Promise.resolve(response(path === "/api/v2/plan" ? plan : otherRun)),
    );
    const editable = { ...spec };
    const request = client.plan(editable, new AbortController().signal);
    editable.budget = 1;
    const displayed = await request;
    expect(displayed.spec.budget).toBe(36);
    expect(Object.isFrozen(displayed.plan.forecast.entries[0])).toBe(true);
    await expect(
      client.generate(displayed, new AbortController().signal),
    ).rejects.toMatchObject({ path: "/plan" });
    await expect(
      client.generate({ ...displayed }, new AbortController().signal),
    ).rejects.toMatchObject({ code: "invalid_plan" });
  });

  it("preserves frozen provenance through draft round-trip and expires it on a math edit", () => {
    const { spec } = runFixture("variant-run-with-frozen-basis");
    const draft = createSymbolDraft(spec);
    expect(prepareSymbolPlan(draft)).toEqual({ valid: true, value: spec });
    const appearance = {
      ...draft,
      symbols: draft.symbols.map((symbol) => ({
        ...symbol,
        art: "alternate-" + symbol.id,
      })),
    };
    expect(prepareSymbolPlan(appearance)).toMatchObject({
      valid: true,
      value: { fitBasis: spec.fitBasis },
    });
    const edited = prepareSymbolPlan({ ...draft, budget: "35" });
    expect(edited.valid).toBe(true);
    if (!edited.valid) throw edited.issue;
    expect(edited.value.fitBasis).toBeUndefined();
  });

  it("keeps the previous submitted run available through same-game edits but disarms generation", async () => {
    const { spec, run } = runFixture("complete-with-later-discards");
    const client = createSymbolClient((path) =>
      Promise.resolve(response(path === "/api/v2/plan" ? run.plan : run)),
    );
    const original = createSymbolDraft(spec);
    const session = createSymbolSession(client, "game", original);
    await session.requestPlan();
    const generated = await session.generate();
    expect(generated?.run).toEqual(run);
    session.edit({ ...original, seed: "1" });
    expect(session.getSnapshot()).toMatchObject({ plan: null, run: generated });
    expect(generated?.spec.seed).toBe(0);
    await expect(session.generate()).rejects.toMatchObject({
      code: "invalid_plan",
    });
    session.reset("another", original);
    expect(session.getSnapshot().run).toBeNull();
  });

  it.each(["quota-exact-impossible", "quota-sampled-unseen"])(
    "retains service support details for %s",
    async (name) => {
      const { request, response: recorded } = fixture(name);
      const client = createSymbolClient(() =>
        Promise.resolve(response(recorded.body, recorded.status)),
      );
      const spec = parseSymbolRunSpec(wire(request.body));
      const result = client.plan(spec, new AbortController().signal);
      await expect(result).rejects.toBeInstanceOf(SymbolServiceError);
      await expect(result).rejects.toMatchObject({
        code: "unsupplied_quota",
        problem: {
          support: name === "quota-exact-impossible" ? "impossible" : "unseen",
        },
      });
    },
  );

  it("preserves busy retry guidance and bounds the actual response bytes", async () => {
    const { spec } = planFixture("fair-line-plan");
    const signal = new AbortController().signal;
    const busy = createSymbolClient(() =>
      Promise.resolve(
        response(
          {
            error: {
              code: "service_busy",
              path: null,
              message: "Try the same request again.",
            },
          },
          503,
          { "Retry-After": "3" },
        ),
      ),
    );
    await expect(busy.plan(spec, signal)).rejects.toMatchObject({
      status: 503,
      code: "service_busy",
      retryAfterSeconds: 3,
    });

    const oversized = createSymbolClient(() =>
      Promise.resolve(
        new Response(new Uint8Array(MAX_SYMBOL_RESPONSE_BYTES + 1), {
          headers: {
            "Content-Type": "application/json",
            "Content-Length": "1",
          },
        }),
      ),
    );
    await expect(oversized.plan(spec, signal)).rejects.toMatchObject({
      code: "response_too_large",
    });
  });
});
