import { expect, test } from "vitest";
import { createGamesClient, readRecord } from "../../games/client";
import { decodeFixedDraft, FIXED_MODEL } from "../../games/fixed-draft";
import { privateCopyExample, savedExamples } from "./saved-examples";

function localClient(responses: { detail: unknown; runs: unknown }) {
  return createGamesClient((path, request) => {
    expect(path).toBe("/api/games");
    if (typeof request.body !== "string")
      throw new Error("The saved-game request must be JSON text.");
    const envelope = readRecord(JSON.parse(request.body) as unknown);
    const operation = readRecord(envelope.operation);
    const type = operation.type;
    if (type !== "detail" && type !== "runs")
      throw new Error("Unexpected saved-game request.");
    return Promise.resolve(Response.json(responses[type]));
  });
}

test("the saved owner example restores a private Targets draft and an available run history", async () => {
  const { owner, ownerRuns } = savedExamples;
  const client = localClient({ detail: owner, runs: ownerRuns });
  const game = await client.detail("synthetic-owner", owner.gameId);
  if (game.access !== "owner")
    throw new Error("The example game must have a signed-in owner.");
  expect(game.visibility).toBe("private");
  expect(game.working).toMatchObject({
    activeModel: FIXED_MODEL,
    view: "targets",
  });
  expect(decodeFixedDraft(game.working.drafts[FIXED_MODEL])).toMatchObject({
    status: "ready",
    draft: { targets: { budget: "125000", rtpPercent: "96" } },
  });
  const history = await client.runs(
    "synthetic-owner",
    game.gameId,
    game.contentRevision,
  );
  expect(history.runs).toMatchObject([
    {
      ordinal: 1,
      availability: "available",
      kind: "diagnostic",
      summary: { retained: 94_558, missingSeeds: 5_442 },
    },
    {
      ordinal: 2,
      availability: "available",
      kind: "pool",
      summary: { retained: 100_000, missingSeeds: 0 },
    },
  ]);
  expect(game.working.selectedRunId).toBe(history.runs[1]?.runId);
});

test("the public example has no draft and its private copy is an independent single-run game", async () => {
  const { publicOwner, reader, readerRuns, ownerRuns } = savedExamples;
  const owners = localClient({ detail: publicOwner, runs: ownerRuns });
  const readers = localClient({ detail: reader, runs: readerRuns });
  await expect(
    owners.detail("synthetic-owner", publicOwner.gameId),
  ).resolves.toMatchObject({ access: "owner", visibility: "public" });
  expect(reader).not.toHaveProperty("working");
  const game = await readers.detail("synthetic-reader", reader.gameId);
  if (game.access !== "public")
    throw new Error("The example reader must have public access.");
  expect(game).not.toHaveProperty("working");
  const history = await readers.runs(
    "synthetic-reader",
    game.gameId,
    game.publicRevision,
  );
  expect(history.runs).toMatchObject([
    { ordinal: 1, availability: "available", kind: "diagnostic" },
    { ordinal: 2, availability: "available", kind: "pool" },
  ]);
  expect(game.readerRunId).toBe(history.runs[1]?.runId);

  for (const source of readerRuns.runs) {
    const copy = privateCopyExample(source);
    const copies = localClient({ detail: copy.game, runs: copy.history });
    const copiedGame = await copies.detail(
      "synthetic-reader",
      copy.game.gameId,
    );
    if (copiedGame.access !== "owner")
      throw new Error("The example copy must belong to the reader.");
    expect(copiedGame).toMatchObject({
      owner: "example-reader",
      visibility: "private",
      working: { view: "run", drafts: {} },
    });
    expect(copiedGame.gameId).not.toBe(game.gameId);
    expect(copiedGame.working.selectedRunId).not.toBe(source.runId);
    const runs = await copies.runs(
      "synthetic-reader",
      copiedGame.gameId,
      copiedGame.contentRevision,
    );
    expect(runs.runs).toMatchObject([
      {
        runId: copiedGame.working.selectedRunId,
        ordinal: 1,
        availability: "available",
        kind: source.kind,
        fingerprint: source.fingerprint,
        origin: "copied",
        sourceRunId: null,
        summary: source.summary,
      },
    ]);
  }
});
