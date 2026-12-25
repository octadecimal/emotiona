import { expect, it } from "vitest";
import { readHistory } from "./history";

const game = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const other = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const revisionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const snapshotHash = "d".repeat(64);
const runId = "e".repeat(32);

const row = {
  id: runId,
  createdAt: 1700000000,
  expiresAt: null,
  state: "paused",
  snapshotHash,
  seedCount: 10000,
  cursor: 5,
  failure: null,
  provenance: null,
  inputDigest: snapshotHash,
  resultDigest: null,
  bytes: 100,
  bookmarked: false,
  available: true,
};
const envelope = {
  measuredBytes: 100,
  reservedBytes: 200,
  ownerQuotaBytes: 2000000,
  installationQuotaBytes: 16000000,
  retentionSeconds: 86400,
};
const revision = { gameId: game, revisionId };
const sweep = {
  studyId: runId,
  sourceMathHash: snapshotHash,
  parameterKind: "cell-weight",
  parameterKey: "feature",
  parameterLabel: "Feature",
  modeId: "base",
  point: 0,
  pointCount: 2,
  centerPoint: 0,
  valueLabel: "Start",
};

it("keeps stored, revision and associated game IDs separate in wire order", () => {
  const { runs } = readHistory({
    ...envelope,
    futureEnvelopeField: true,
    runs: [
      { ...row, gameId: game, futureRowField: true },
      {
        ...row,
        gameId: game,
        provenance: {
          revision,
          targetHash: snapshotHash,
          planHash: snapshotHash,
          sourceJob: runId,
          sweep,
          futureProvenanceField: true,
        },
      },
      { ...row, gameId: other, provenance: { revision } },
      { ...row, gameId: null, provenance: { revision } },
      { ...row, provenance: { revision } },
      row,
    ].map((run, index) => ({
      ...run,
      id: (6 - index).toString().repeat(32),
    })),
  });
  expect(
    runs.map((run) => [
      run.id[0],
      run.gameId,
      run.revisionGameId,
      run.revisionId,
      run.associatedGameId,
      run.associationConflict,
    ]),
  ).toEqual([
    ["6", game, null, null, game, false],
    ["5", game, game, revisionId, game, false],
    ["4", other, game, revisionId, null, true],
    ["3", null, game, revisionId, null, false],
    ["2", undefined, game, revisionId, null, false],
    ["1", undefined, null, null, null, false],
  ]);
  expect(runs[1]).toMatchObject({
    createdAt: row.createdAt,
    state: "paused",
    target: snapshotHash,
    plan: snapshotHash,
    source: runId,
    sweep: { id: runId, index: 0, centerPoint: 0, payoutOnly: false },
  });
});

it.each([
  { createdAt: undefined },
  { createdAt: Number.MAX_SAFE_INTEGER + 1 },
  { expiresAt: -1 },
  { state: "complete" },
  { id: "A".repeat(32) },
  { snapshotHash: "d".repeat(63) },
  { inputDigest: false },
  { resultDigest: "D".repeat(64) },
  { gameId: game.toUpperCase() },
  { gameId: game.replace("-4", "-5") },
  { gameId: undefined },
  { available: 1 },
  { bookmarked: "false" },
  { seedCount: 0.5 },
  { cursor: -1 },
  { bytes: "100" },
  { failure: [] },
  { provenance: [] },
  { provenance: { revision: false } },
  { provenance: { revision: { gameId: game } } },
  { provenance: { revision: { gameId: null, revisionId } } },
  { provenance: { targetHash: "bad" } },
  { provenance: { planHash: [] } },
  { provenance: { sourceJob: "bad" } },
  { provenance: { sweep: { ...sweep, extra: true } } },
  { provenance: { sweep: { ...sweep, pointCount: 11 } } },
])("rejects malformed history row %j", (override) => {
  expect(() =>
    readHistory({ ...envelope, runs: [{ ...row, ...override }] }),
  ).toThrow();
});

it("retains the legacy sweep fallback", () => {
  const result = readHistory({
    ...envelope,
    runs: [{ ...row, provenance: { sweep: { studyId: runId } } }],
  });
  expect(result.runs[0]?.sweep).toBeNull();
});

it.each([
  { runs: null },
  { runs: Array.from({ length: 321 }, () => row) },
  { measuredBytes: -1 },
  { reservedBytes: false },
  { ownerQuotaBytes: "100" },
  { installationQuotaBytes: null },
  { retentionSeconds: 1.5 },
])("rejects malformed history envelope %j", (override) => {
  expect(() =>
    readHistory({ ...envelope, runs: [row], ...override }),
  ).toThrow();
});
