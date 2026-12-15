import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import exchanges from "../../../../../docs/reel-strips/v3/examples.json";
import vectors from "../../../../../docs/reel-strips/v3/vectors.json";
import { applyReelEdit } from "../editor/reel-edits";
import {
  commitDraft,
  draftForecast,
  draftRunSpec,
  editDraftPaths,
  openReelDraft,
  proposeResize,
  undoDraft,
} from "./draft";
import {
  forecastIdentityBytes,
  hashReelForecast,
  hashReelRun,
  reelStop,
  runIdentityBytes,
} from "./identity";
import { reelScenarios } from "./fixture-client";
import {
  createReelClient,
  encodeReelJson,
  parseReelRequest,
  parseReelResponse,
  readReelForecast,
  readReelForecastRequest,
  readReelPlan,
  readReelRunSpec,
  readReelShape,
} from "./wire";

function exchange(name: string) {
  const value = exchanges.find((entry) => entry.name === name);
  if (!value || !("body" in value.request))
    throw new Error("Invalid test exchange " + name);
  return { input: value.request.body, output: value.response.body };
}

afterEach(() => vi.unstubAllGlobals());

describe("v3 reel wire contract", () => {
  it("matches the independent starter and reference forecast fixtures", () => {
    for (const name of [
      "lines-aabb",
      "lines-abab",
      "any-aabb",
      "any-abab",
      "sampled-any-exact-marginal",
      "sampled-unseen",
      "wide-exact-2-to-64",
    ]) {
      const { input, output } = exchange(name);
      const request = readReelForecastRequest(input);
      expect(readReelForecast(output, request)).toEqual(output);
    }
    const { input, output } = exchange("starter-plan");
    const spec = readReelRunSpec(input);
    expect(draftRunSpec(openReelDraft(spec))).toEqual(input);
    expect(readReelPlan(output, spec).estimatedDraws).toBe("16");
  });

  it("rejects unknown, invalid, duplicate or non-integer fields and malformed UTF-8", () => {
    for (const name of [
      "invalid-symbol-reference",
      "invalid-symbol-order",
      "unknown-model-field",
      "key-cap-overflow",
      "stop-cap-overflow",
      "unsupported-engine",
    ]) {
      expect(
        () => readReelForecastRequest(exchange(name).input),
        name,
      ).toThrow();
    }
    const known = reelScenarios.starter;
    const raw = JSON.stringify(known.forecast);
    const draftSpec = JSON.stringify(known.spec);
    expect(parseReelRequest(draftSpec, "plan")).toEqual(known.spec);
    expect(() =>
      parseReelRequest(draftSpec.replace('"budget":8', '"budget":8.0'), "plan"),
    ).toThrow("integer token");
    expect(() =>
      parseReelResponse(raw.replace('"api":3', '"api":3,"api":3'), "Forecast"),
    ).toThrow("unique");
    expect(() =>
      parseReelResponse(raw.replace('"engine":3', '"engine":3e0'), "Forecast"),
    ).toThrow("integer token");
    expect(() =>
      parseReelResponse(new Uint8Array([0xc0, 0xaf]), "Forecast"),
    ).toThrow("UTF-8");
    expect(() =>
      parseReelResponse(raw.replace('"grouped"', '"\\ud800"'), "Forecast"),
    ).toThrow("surrogates");
    expect(() =>
      parseReelResponse(new Uint8Array(8_388_609), "Forecast"),
    ).toThrow("encoded byte limit");
    expect(() => encodeReelJson("é".repeat(32_768))).toThrow(
      "encoded byte limit",
    );
    expect(
      new TextEncoder().encode(encodeReelJson("é".repeat(32_767))).byteLength,
    ).toBe(65_536);
    expect(() =>
      readReelForecast({ ...known.forecast, expectedRtp: "1/1" }),
    ).toThrow("distribution");
    expect(() =>
      readReelForecast({
        ...known.forecast,
        versions: { ...known.forecast.versions, fitter: 2 },
      }),
    ).toThrow();
  });

  it("measures request and response bytes at the transport seam before interpreting JSON", async () => {
    const request = readReelForecastRequest(exchange("lines-aabb").input);
    const send = vi.fn(() =>
      Promise.resolve(
        new Response('{"api":3,"api":3}', {
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const client = createReelClient(send);
    const signal = new AbortController().signal;
    await expect(client.forecast(request, signal)).rejects.toThrow("unique");
    expect(send).toHaveBeenCalledWith(
      "forecast",
      JSON.stringify(request),
      signal,
    );
  });

  it("matches all canonical byte and hash vectors including the first fit basis and ordered edits", async () => {
    vi.stubGlobal("crypto", webcrypto);
    for (const vector of vectors.canonical) {
      const { output } = exchange(vector.example);
      if (!("spec" in output && "plan" in output && "swaps" in output))
        throw new Error("Missing bundle");
      const spec = readReelRunSpec(output.spec);
      const plan = readReelPlan(output.plan, spec);
      const swaps = readReelShape("Swaps", output.swaps);
      const request = { versions: spec.versions, model: spec.model };
      const forecastHeader = Buffer.from(
        "emotiona-reel-forecast-v3\0",
      ).toString("hex");
      const runHeader = Buffer.from("emotiona-reel-v3\0").toString("hex");
      expect(Buffer.from(forecastIdentityBytes(request)).toString("hex")).toBe(
        forecastHeader + vector.forecastBytesHex,
      );
      expect(
        Buffer.from(runIdentityBytes(spec, plan.quotas, swaps)).toString("hex"),
      ).toBe(runHeader + vector.runBytesHex);
      expect(await hashReelForecast(request)).toBe(vector.forecastHash);
      expect(await hashReelRun(spec, plan.quotas, swaps)).toBe(
        vector.fingerprint,
      );
    }
  });

  it("matches all pinned stop vectors including the maximum generation seed", async () => {
    vi.stubGlobal("crypto", webcrypto);
    for (const { lengths, domain, seed, indices } of vectors.stops) {
      expect(
        await Promise.all(
          lengths.map((length, lane) =>
            reelStop(domain, BigInt(seed), lane, length),
          ),
        ),
      ).toEqual(indices);
    }
  });

  it("retains the original fit through relabeling and exits it on a normal math edit", () => {
    const spec = readReelRunSpec(
      exchange("frozen-variance-original-fit").input,
    );
    const draft = openReelDraft(spec);
    expect(draftRunSpec(draft)).toEqual(spec);
    const renamed = {
      ...draft,
      symbols: draft.symbols.map((symbol) => ({
        ...symbol,
        name: symbol.name + " renamed",
      })),
    };
    expect(draftRunSpec(renamed).fitBasis).toEqual(spec.fitBasis);
    const resizedBudget = { ...renamed, budget: "200" };
    expect(draftRunSpec(resizedBudget).fitBasis).toBeUndefined();
  });
});

it("stages an isolated copy, requires window and path repair, then restores exact pre-resize data", () => {
  const draft = openReelDraft(reelScenarios.starter.spec);
  const short = {
    ...draft,
    strips: draft.strips.map((strip, index) =>
      index === 4 ? strip.slice(0, 3) : strip,
    ),
  };
  const history = { past: [], present: short, future: [] };
  const staged = proposeResize(short, { columns: 6, rows: 4 });
  expect(staged.strips[5]).toEqual(["A", "A", "B"]);
  expect(staged.strips[5]).not.toBe(staged.strips[4]);
  expect(staged.lines.paths.map(({ rows }) => rows.at(-1))).toEqual([
    null,
    null,
    null,
  ]);
  expect(() => draftForecast(staged)).toThrow();
  let repaired = staged;
  for (const [index, path] of staged.lines.paths.entries()) {
    repaired = editDraftPaths(repaired, { type: "select", id: path.id });
    repaired = editDraftPaths(repaired, {
      type: "set-row",
      column: 5,
      row: index,
    });
  }
  expect(() => draftForecast(repaired)).toThrow("Reel 5");
  for (const reel of [4, 5])
    repaired = {
      ...repaired,
      strips: applyReelEdit(repaired.strips, 4, {
        type: "insert",
        reel,
        index: 0,
        symbol: "B",
      }),
    };
  expect(draftForecast(repaired).model.strips[5]).toEqual([0, 1, 0, 1]);
  expect(undoDraft(commitDraft(history, repaired)).present).toBe(short);
  const shrunken = proposeResize(short, { columns: 4, rows: 3 });
  const regrown = proposeResize(shrunken, { columns: 5, rows: 3 });
  expect(regrown.strips.slice(0, 4)).toEqual(short.strips.slice(0, 4));
  expect(regrown.strips[4]).toEqual(short.strips[3]);
  expect(short.strips[4]).toEqual(["A", "A", "B"]);
});
