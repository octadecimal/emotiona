import { expect, test } from "@playwright/test";
import { createArrangementClient } from "../src/reels/search/client";
import { applyReelEdit } from "../src/reels/editor/reel-edits";
import { createReelWorkspaceClient } from "../src/reels/workspace/service";
import type { ReelWorkspaceTransport } from "../src/reels/workspace/service";
import type { HistoryRun } from "../src/reels/workspace/comparison";
import {
  exampleSeed,
  gameId,
  originalForecastInput,
  originalStrips,
  reorderedStrips,
  sourceSpec,
} from "../src/tour/reels/study-inputs";
import recorded from "../src/tour/reels/study-results.json" with { type: "json" };

test("reproduces the tour's reel reorder, seed, search and variant through the shipped services", async ({
  request,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Use the isolated Studio E2E runner.");
  const transport: ReelWorkspaceTransport = async (operation, body, signal) => {
    signal.throwIfAborted();
    const path = "/api/v3/" + operation;
    const response = await request.post(path, {
      headers: { Origin: baseURL, "Content-Type": "application/json" },
      data: body,
    });
    const result = await response.text();
    expect(response.status(), path + " " + result).toBe(200);
    return new Response(result, { headers: response.headers() });
  };
  const client = createReelWorkspaceClient(transport);
  const search = createArrangementClient((body, signal) =>
    transport("search", body, signal),
  );
  const signal = new AbortController().signal;
  const before = originalForecastInput.model.strips;
  const after = sourceSpec.model.strips;
  expect(before).toEqual([
    [0, 1, 0, 1],
    [0, 0, 1, 1],
    [0, 0, 1, 1],
  ]);
  expect(after).toEqual([[0, 0, 1, 1], before[1], before[2]]);
  const moved = applyReelEdit(originalStrips, sourceSpec.model.rows, {
    type: "move",
    reel: 0,
    index: 2,
    to: 1,
  });
  expect(moved).toEqual(reorderedStrips);
  const original = await client.draft.forecast(originalForecastInput, signal);
  expect(original).toEqual(recorded.before);
  expect(original.hitRate).toBe("275/4");

  const reordered = await client.draft.forecast(
    { versions: sourceSpec.versions, model: sourceSpec.model },
    signal,
  );
  expect(reordered).toEqual(recorded.source.plan.forecast);
  expect(reordered.hitRate).toBe("525/8");

  const source = await client.generate(sourceSpec, signal);
  expect(source.run).toEqual(recorded.source);
  expect(source.shuffledSeedIds).toContain(exampleSeed);
  const detail = await client.detail(source, exampleSeed, signal);
  expect(detail).toEqual(recorded.detail);
  expect(detail.stops).toEqual([0, 3, 0]);
  expect(detail.key).toBe("1/1");
  expect([detail.cells[1], detail.cells[4]]).toEqual(["L", "C"]);

  const result = await search({ spec: sourceSpec, swaps: [] }, signal);
  expect(result).toEqual(recorded.search);
  const selected = result.selected;
  expect(selected.index).toBe(6);
  expect(result.trials[selected.index]?.swap).toEqual({
    reel: 1,
    from: 0,
    to: 3,
  });
  expect(result.source.estimate.estimatedDraws).toBe("7");
  expect(
    result.finalists.find(({ index }) => index === selected.index)?.estimate
      .estimatedDraws,
  ).toBe("6");
  expect(selected.spec.fitBasis).toMatchObject({
    strips: sourceSpec.model.strips,
    quotas: source.run.plan.quotas,
  });
  const variant = await client.generate(selected.spec, signal);
  expect(variant.run).toEqual(recorded.variant);
  expect(variant.run.plan.quotas).toEqual(source.run.plan.quotas);
  expect(variant.runFingerprint).not.toBe(source.runFingerprint);

  const baseline = {
    id: "source",
    gameId,
    gameTitle: "Midnight Valley",
    label: "Source run",
    apiVersion: 3,
    submitted: source,
  } satisfies HistoryRun;
  const active = {
    ...baseline,
    id: "variant",
    label: "Optimized variant",
    sourceRunId: baseline.id,
    submitted: variant,
  };
  const comparison = await client.compare(active, baseline, signal);
  expect(comparison).toEqual(recorded.comparison);
  expect(comparison.active.lastFillAt).toBe(10);
  expect(comparison.baseline.lastFillAt).toBe(6);
});
