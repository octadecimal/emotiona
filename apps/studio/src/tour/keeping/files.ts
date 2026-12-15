import reference from "../../../../../docs/solar-ridge/reference/runs.json";
import {
  bundleKind,
  createServiceClient,
  parseRunSpec,
} from "../../targets/service";
import type { Bundle, Run } from "../../targets/service";

export const keepingTitle = "Midnight Valley";
const gameId = "a902ada6-bbbd-4c3c-9963-dc147897076b";
export type FileKind = Bundle["kind"];

export const referenceFingerprints = {
  pool: "cc5545760ae7bcd8e21455c2998ed6a30456defd4b067ee8dd23262746223a70",
  diagnostic:
    "2eb96854d56db14e53a9cec2ca48b40b26f062ff8faadd42ed2af0e388d37289",
} as const;

function example(kind: FileKind, name: string) {
  const run = reference.runs.find((entry) => entry.name === name);
  if (!run) throw new Error(`Missing reference run ${name}.`);
  const spec = parseRunSpec({
    seed: reference.seed,
    budget: run.budget,
    poolSize: reference.poolSize,
    rtpPercent: reference.rtpPercent,
    hitPercent: reference.hitPercent,
    volatility: reference.volatility.toLowerCase(),
    quotas: { mode: "fixed", counts: reference.quotas },
    thresholds: run.thresholds,
  });
  return { kind, run, spec };
}

export const fileExamples = {
  pool: example("pool", "variant-g32"),
  diagnostic: example("diagnostic", "tight"),
};

// These requests only calculate or verify a result. In particular, an expired
// session must not dispatch Studio's global sign-out event from this scene.
const service = createServiceClient((path, body, signal) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  }),
);

function checkReference(run: Run, kind: FileKind) {
  const expected = fileExamples[kind].run;
  if (
    bundleKind(run.checks) !== kind ||
    run.retained.count !== expected.retained.n ||
    run.retained.twicePayout !== expected.retained.twicePayout ||
    run.retained.counts.some(
      (value, index) => value !== expected.retained.counts[index],
    ) ||
    run.candidates.counts.some(
      (value, index) => value !== expected.candidates.counts[index],
    ) ||
    run.lastFillAt !== expected.lastFillAt ||
    expected.firstFiveShuffledSeeds.some(
      (seed, index) => run.shuffledSeeds[index] !== seed,
    )
  ) {
    throw new Error(
      "The verified result differs from the Midnight Valley example.",
    );
  }
}

export async function prepareFile(kind: FileKind, signal: AbortSignal) {
  const { spec } = fileExamples[kind];
  const run = await service.generate(spec, signal);
  checkReference(run, kind);
  const bundle = await service.exportBundle(
    { gameId, title: keepingTitle, spec, swaps: [], run },
    signal,
  );
  return new File([JSON.stringify(bundle)], `midnight-valley-${kind}.json`, {
    type: "application/json",
  });
}

export async function verifyFile(
  file: File,
  kind: FileKind,
  signal: AbortSignal,
) {
  const replay = await service.replayFile(file, signal);
  checkReference(replay.run, kind);
  return replay;
}
