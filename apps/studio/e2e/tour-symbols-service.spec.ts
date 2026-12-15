import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import {
  anyPaysSpec,
  exampleSeed,
  fixedSpec,
  gameId,
  sourceSpec,
} from "../src/tour/symbols/study-inputs";
import recorded from "../src/tour/symbols/study-results.json" with { type: "json" };
import { studyPayload } from "./symbol-workflow-wire";

async function compute(
  request: APIRequestContext,
  origin: string,
  path: string,
  data: object,
): Promise<unknown> {
  const response = await request.post(path, {
    headers: { Origin: origin },
    data,
  });
  expect(response.status(), `${path}: ${await response.text()}`).toBe(200);
  return response.json() as Promise<unknown>;
}

test("reproduces the tour's recorded Symbols study through the shipped services", async ({
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Use the isolated Studio E2E runner.");
  const post = (path: string, data: object) =>
    compute(request, baseURL, path, data);
  const { versions, model } = sourceSpec;
  expect(await post("/api/v2/forecast", { versions, model })).toEqual(
    recorded.sourceRun.plan.forecast,
  );
  expect(await post("/api/v2/plan", sourceSpec)).toEqual(
    recorded.sourceRun.plan,
  );
  const source = studyPayload("Run", await post("/api/v2/runs", sourceSpec));
  expect(source).toEqual(recorded.sourceRun);
  const seeds = Buffer.from(source.shuffledSeeds, "base64");
  expect(
    Array.from({ length: seeds.length / 4 }, (_, index) =>
      seeds.readUInt32BE(index * 4),
    ),
  ).toContain(exampleSeed);

  const lines = await post("/api/v2/detail", {
    spec: sourceSpec,
    seed: exampleSeed,
  });
  const anyPays = await post("/api/v2/detail", {
    spec: anyPaysSpec,
    seed: exampleSeed,
  });
  expect(lines).toEqual(recorded.lines);
  expect(anyPays).toEqual(recorded.anyPays);
  expect(recorded.lines.cells).toEqual(recorded.anyPays.cells);

  const search = await post("/api/v2/search", {
    ...sourceSpec,
    quotas: { mode: "explicit", counts: source.plan.quotas },
  });
  expect(search).toMatchObject({
    source: { estimatedDraws: source.plan.estimatedDraws },
    selected: {
      index: recorded.trial,
      estimate: { estimatedDraws: recorded.variantRun.plan.estimatedDraws },
      spec: recorded.variant,
    },
  });
  const variantSpec = studyPayload("RunSpec", recorded.variant);
  expect(variantSpec.fitBasis?.quotas).toEqual(source.plan.quotas);
  expect(await post("/api/v2/plan", variantSpec)).toEqual(
    recorded.variantRun.plan,
  );
  const variant = studyPayload("Run", await post("/api/v2/runs", variantSpec));
  expect(variant).toEqual(recorded.variantRun);
  expect(variant.plan.quotas).toEqual(source.plan.quotas);
  expect(variant.candidates).toEqual(source.candidates);
  expect(variant.retained).toEqual(source.retained);

  expect(await post("/api/v1/runs", fixedSpec)).toEqual(recorded.fixedRun);
  const active = { gameId, apiVersion: 2, spec: variantSpec, swaps: [] };
  expect(
    await post("/api/v2/compare", {
      active,
      baseline: { gameId, apiVersion: 2, spec: sourceSpec, swaps: [] },
    }),
  ).toEqual(recorded.symbolsComparison);
  expect(
    await post("/api/v2/compare", {
      active,
      baseline: { gameId, apiVersion: 1, spec: fixedSpec, swaps: [] },
    }),
  ).toEqual(recorded.fixedComparison);
});

test("keeps the standalone tour entries out of the release build", async () => {
  const dist = process.env.EMOTIONA_E2E_STATIC_DIR;
  if (!dist) throw new Error("Use the isolated Studio E2E runner.");
  const entries = await readdir(dist);
  const manifest = await readFile(join(dist, ".vite", "manifest.json"), "utf8");
  for (const name of ["symbols", "keeping"]) {
    expect(entries).not.toContain(`tour-${name}.html`);
    expect(manifest).not.toContain(`tour/${name}/preview.tsx`);
  }
});
