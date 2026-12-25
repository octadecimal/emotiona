import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const schema = read("schema.json");
const examples = read("examples.json");
const study = read("study.json");
const reference = read("../reference/runs.json");
const sum = (values) => values.reduce((total, value) => total + value, 0);
const roundTrip = (value) => JSON.parse(JSON.stringify(value));
const maxEstimate = 2n ** 64n - 1n;
const maxSeed = 2 ** 32 - 1;
const fitted = { mode: "fitted" };

function readEstimate(decimal) {
  const estimate = BigInt(decimal);
  assert(estimate <= maxEstimate, "draw estimate exceeds u64");
  return estimate;
}

function probabilities(thresholds) {
  return thresholds.map((threshold, i) => threshold - (thresholds[i - 1] ?? 0));
}

function checkPlan(spec, plan) {
  assert.equal(sum(plan.quotas), spec.poolSize);
  if (spec.quotas.mode === "fixed") assert.deepEqual(plan.quotas, spec.quotas.counts);

  assert.equal(plan.keepPercent, spec.budget === 0 ? null : 100 * spec.poolSize / spec.budget);
  assert.deepEqual(
    plan.rtpContributionPoints,
    plan.quotas.map((count, i) => 100 * (count * reference.payouts[i]) / spec.poolSize),
  );
  const supply = probabilities(spec.thresholds);
  assert(supply.every((p) => p >= 0));
  assert(spec.budget === 0 || spec.seed + spec.budget - 1 <= maxSeed);
  const ratios = plan.quotas.map((quota, i) => quota === 0 ? 0 : quota / supply[i]);
  const limitingRatio = Math.max(...ratios);
  assert.equal(plan.limitingBucket, ratios.indexOf(limitingRatio));
  assert.equal(readEstimate(plan.estimatedDraws), BigInt(Math.ceil(limitingRatio)));
}

function checkMetrics(metrics, expectedCounts) {
  assert.deepEqual(metrics.counts, expectedCounts);
  assert.equal(metrics.count, sum(expectedCounts));
  assert.equal(metrics.twicePayout, sum(expectedCounts.map((count, i) => count * 2 * reference.payouts[i])));
  const { count, twicePayout } = metrics;
  assert.equal(metrics.rtpPercent, count === 0 ? null : 100 * (twicePayout / 2) / count);
  assert.equal(metrics.hitPercent, count === 0 ? null : 100 * (count - expectedCounts[0]) / count);
  assert.equal(metrics.sigma === null, count === 0);
}

function checkRun(spec, run) {
  checkPlan(spec, run.plan);
  const { quotas, targetSigma } = run.plan;
  const candidates = Array(9).fill(0);
  const retained = Array(9).fill(0);
  const fillAt = Array(9).fill(null);
  const earliestSeeds = new Set();
  assert.equal(run.drawBuckets.length, spec.budget);
  for (const [offset, bucket] of run.drawBuckets.entries()) {
    candidates[bucket]++;
    if (retained[bucket] < quotas[bucket]) {
      earliestSeeds.add(spec.seed + offset);
      retained[bucket]++;
      if (retained[bucket] === quotas[bucket]) fillAt[bucket] = offset + 1;
    }
  }

  checkMetrics(run.candidates, candidates);
  checkMetrics(run.retained, retained);
  assert.deepEqual(new Set(run.shuffledSeeds), earliestSeeds);
  assert.deepEqual(run.bucketFillAt, fillAt);

  const quotasMet = retained.every((count, i) => count === quotas[i]);
  const within = (value, target, tolerance) =>
    value !== null && value >= target - tolerance && value <= target + tolerance;
  assert.equal(run.lastFillAt, quotasMet ? Math.max(...fillAt) : null);
  assert.deepEqual(run.checks, {
    rtp: within(run.retained.rtpPercent, spec.rtpPercent, 0.10),
    hitRate: within(run.retained.hitPercent, spec.hitPercent, 0.10),
    volatility: within(run.retained.sigma, targetSigma, 0.05),
    poolSize: run.retained.count === spec.poolSize,
    quotas: quotasMet,
  });
}

function checkStudy(validateSpec) {
  assert.deepEqual(study.map(({ name }) => name), reference.runs.map(({ name }) => name));
  const projectMetrics = ({ counts, n, twicePayout, rtpPercent }) =>
    ({ counts, count: n, twicePayout, rtpPercent });
  for (const [index, { name, request, expectedSummary }] of study.entries()) {
    const vector = reference.runs[index];
    assert.equal(request.path, "/api/v1/runs");
    assert(validateSpec(request.body), JSON.stringify(validateSpec.errors));
    assert.deepEqual(request.body, {
      seed: reference.seed,
      budget: vector.budget,
      poolSize: reference.poolSize,
      rtpPercent: reference.rtpPercent,
      hitPercent: reference.hitPercent,
      volatility: reference.volatility.toLowerCase(),
      quotas: name === "variant-g32" ? { mode: "fixed", counts: reference.quotas } : fitted,
      thresholds: vector.thresholds,
    });
    assert.deepEqual(expectedSummary, {
      plan: { quotas: reference.quotas, estimatedDraws: String(vector.estimatedDraws) },
      lastFillAt: vector.lastFillAt,
      candidates: projectMetrics(vector.candidates),
      retained: projectMetrics(vector.retained),
      firstFiveShuffledSeeds: vector.firstFiveShuffledSeeds,
    });
  }
}

const temp = mkdtempSync(join(tmpdir(), "emotiona-contract-"));
try {
  execSync("npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund ajv@8.17.1", {
    cwd: temp,
    stdio: "inherit",
  });
  const require = createRequire(join(temp, "validator.cjs"));
  const Ajv = require("ajv/dist/2020").default;
  const ajv = new Ajv({ allErrors: true });
  ajv.addSchema(schema);
  const definition = (name) => ajv.getSchema(`${schema.$id}#/$defs/${name}`);
  const [validateSpec, validatePlan, validateRun, validateError] =
    ["RunSpec", "Plan", "Run", "ErrorResponse"].map(definition);
  const [validateExport, validateBundle, validateReplay] =
    ["ExportRequest", "Bundle", "ReplayResult"].map(definition);
  const validate = (validator, value) => assert(validator(value), JSON.stringify(validator.errors));
  const byName = (name) => examples.find((example) => example.name === name);
  const spec = byName("zero-budget").request.body;
  assert.equal(validateSpec(spec), true, "accept a zero-budget RunSpec");
  assert.equal(validateSpec({ ...spec, apiVersion: 1 }), false, "reject an inline version in RunSpec");

  const completeExample = byName("complete");
  const completeResult = completeExample.response.body;
  const exportRequest = {
    gameId: "00000000-0000-4000-8000-000000000001",
    title: "Solar Ridge",
    spec: completeExample.request.body,
    swaps: [],
  };
  const fingerprint = "a".repeat(64);
  const bundle = {
    ...exportRequest, fingerprint, kind: "pool", schemaVersion: 1, engineVersion: 1,
    shuffledSeeds: completeResult.shuffledSeeds, checks: completeResult.checks,
  };
  const replay = { ...exportRequest, fingerprint, run: completeResult };
  validate(validateExport, exportRequest);
  validate(validateBundle, bundle);
  validate(validateReplay, replay);
  assert.equal(validateExport({ ...exportRequest, gameId: "Solar Ridge" }), false);
  assert.equal(validateBundle({ ...bundle, engineVersion: 2 }), false);
  assert.equal(validateBundle({ ...bundle, runId: "session-only" }), false);
  assert.equal(validateBundle({ ...bundle, shuffledSeeds: [0, 0] }), false);
  assert.equal(validateReplay({ ...replay, shuffledSeeds: completeResult.shuffledSeeds }), false);

  const errorCases = {
    "unknown-field": [422, "invalid_run_spec", ({ body }) => !validateSpec(body) && "gameId" in body],
    "empty-pool": [422, "empty_pool", ({ body }) => body.poolSize === 0 && !validateSpec(body)],
    "budget-over-limit": [422, "invalid_run_spec", ({ body }) => body.budget > 500000 && !validateSpec(body)],
    "decreasing-thresholds": [422, "invalid_thresholds", ({ body }) =>
      validateSpec(body) && probabilities(body.thresholds).some((p) => p < 0)],
    "wrong-quota-total": [422, "invalid_quota_total", ({ body }) =>
      validateSpec(body) && sum(body.quotas.counts) !== body.poolSize],
    "infeasible-targets": [422, "infeasible_targets", ({ body }) =>
      validateSpec(body) && body.rtpPercent === 0 && body.hitPercent * body.poolSize / 100 >= 1],
    "unsupplied-bucket": [422, "unsupplied_quota", ({ body }, { bucket }) =>
      validateSpec(body) && bucket === 1 && probabilities(body.thresholds)[bucket] === 0],
    "estimate-overflow": [422, "estimate_overflow", ({ body }) =>
      validateSpec(body) && BigInt(body.poolSize / body.thresholds[0]) > maxEstimate],
    "seed-range-overflow": [422, "seed_range_overflow", ({ body }) =>
      validateSpec(body) && body.seed + body.budget - 1 > maxSeed],
    "unsupported-version": [404, "unsupported_api_version", ({ path, body }) =>
      path === "/api/v2/runs" && validateSpec(body)],
    "unsupported-media-type": [415, "unsupported_media_type", ({ contentType, body }) =>
      contentType === "text/plain" && validateSpec(body)],
    "malformed-json": [400, "malformed_json", ({ rawBody }) => {
      assert.throws(() => JSON.parse(rawBody), SyntaxError);
      return true;
    }],
  };

  for (const example of examples) {
    const { name, request, response } = example;
    assert.deepEqual(roundTrip(example), example, name);
    if (response.status === 200) {
      validate(validateSpec, request.body);
      if (request.path === "/api/v1/plan") {
        validate(validatePlan, response.body);
        checkPlan(request.body, response.body);
      } else {
        assert.equal(request.path, "/api/v1/runs");
        validate(validateRun, response.body);
        checkRun(request.body, response.body);
      }
    } else {
      validate(validateError, response.body);
      const [status, code, triggersError] = errorCases[name];
      assert.equal(response.status, status, name);
      assert.equal(response.body.error.code, code, name);
      assert(triggersError(request, response.body.error), name);
    }
  }
  assert.deepEqual(examples.filter(({ response }) => response.status !== 200).map(({ name }) => name).sort(),
    Object.keys(errorCases).sort());

  const complete = byName("complete").response.body;
  const short = byName("budget-below-pool").response.body;
  // The core fixes both orders. Membership alone cannot detect a different shuffle.
  assert.deepEqual(complete.drawBuckets, [0, 0, 1, 0, 1, 0, 1, 1]);
  assert.deepEqual(complete.shuffledSeeds, [0, 4, 1, 2]);
  assert.deepEqual(short.drawBuckets, [0, 0, 1]);
  assert.deepEqual(short.shuffledSeeds, [0, 2, 1]);
  const fixedPlan = byName("fixed-plan").request.body;
  const estimate = readEstimate(roundTrip(byName("large-estimate").response.body).estimatedDraws);
  assert.equal(estimate, 18014398509481984n);
  assert(estimate > BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(readEstimate("18446744073709551615"), maxEstimate);
  assert.throws(() => readEstimate("18446744073709551616"), /exceeds u64/);
  const bits = (value) => {
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleBE(value);
    return bytes.toString("hex");
  };
  assert.equal(bits(roundTrip(fixedPlan).rtpPercent), "4039000000000001");
  assert.equal(bits(roundTrip(fixedPlan).hitPercent), "4049000000000001");
  assert.equal(bits(roundTrip(byName("large-estimate").request.body).thresholds[0]), "3c90000000000000");

  for (const invalid of [
    { ...spec, seed: 4294967296 },
    { ...spec, seed: 0.5 },
    { ...spec, poolSize: 500001 },
    { ...spec, budget: -1 },
    { ...spec, quotas: { mode: "fitted", counts: complete.plan.quotas } },
    { ...spec, quotas: { mode: "fixed" } },
    { ...spec, thresholds: spec.thresholds.slice(1) },
    { ...spec, thresholds: spec.thresholds.with(8, 0.99) },
  ]) {
    assert.equal(validateSpec(invalid), false, JSON.stringify(invalid));
  }
  assert.equal(validatePlan({ ...complete.plan, estimatedDraws: 4 }), false);
  assert.equal(validatePlan({ ...complete.plan, estimatedDraws: "04" }), false);
  assert.equal(validatePlan({ ...complete.plan, estimatedDraws: "4e0" }), false);
  assert.equal(validateRun({ ...complete, drawBuckets: [9] }), false);
  assert.equal(validateRun({ ...complete, shuffledSeeds: [0, 0] }), false);
  assert.equal(validateRun({ ...complete, lastFillAt: 0 }), false);
  const validateCompareRequest = definition("CompareRequest");
  const validateComparison = definition("Comparison");
  for (const code of ["unauthenticated", "forbidden_origin", "mismatched_game_ids", "bundle_mismatch", "unsupported_bundle_version"]) {
    validate(validateError, { error: { code, message: "Request rejected.", path: null } });
  }
  const runInput = { gameId: "12345678-1234-4321-8abc-123456789abc", spec, swaps: [] };
  validate(validateCompareRequest, { active: runInput, baseline: runInput });
  validate(validateCompareRequest, { active: { ...runInput, swaps: [[0, maxSeed]] }, baseline: runInput });
  assert.equal(validateCompareRequest({ active: runInput, baseline: { ...runInput, gameId: " " } }), false);
  assert.equal(validateCompareRequest({ active: runInput, baseline: { ...runInput, gameId: runInput.gameId.toUpperCase() } }), false);
  for (const pair of [[0], [0, 1, 2], [0, maxSeed + 1], { retainedSeed: 0, replacementSeed: 1 }]) {
    assert.equal(validateCompareRequest({ active: { ...runInput, swaps: [pair] }, baseline: runInput }), false);
  }
  assert.equal(validateCompareRequest({ active: { ...runInput, name: "Solar Ridge" }, baseline: runInput }), false);
  const emptySupply = { estimatedDraws: "4", lastFillAt: null, shortage: 4, candidateSupply: [-2, -2, 0, 0, 0, 0, 0, 0, 0] };
  const emptyDelta = { counts: Array(9).fill(0), count: 0, twicePayout: 0, rtpPp: null, hitPp: null, sigma: null };
  const emptyComparison = { active: emptySupply, baseline: emptySupply, candidates: emptyDelta, retained: emptyDelta, sharedSeedCount: 0, sharedSeedPercent: null };
  validate(validateComparison, emptyComparison);
  assert.equal(validateComparison({ ...emptyComparison, active: { ...emptySupply, estimatedDraws: 4 } }), false);
  const unsupplied = byName("unsupplied-bucket").response.body.error;
  const { bucket, ...missingBucket } = unsupplied;
  assert.equal(validateError({ error: missingBucket }), false);
  assert.equal(validateError({ error: { ...unsupplied, code: "invalid_thresholds" } }), false);

  checkStudy(validateSpec);
  console.log(`Validated ${examples.length} HTTP examples and ${study.length} study projections.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
