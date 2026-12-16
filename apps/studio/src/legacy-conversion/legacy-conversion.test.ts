import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  returnKey,
  scoreReels,
  totalAward,
  visibleReels,
} from "../reels/draft/score-reels";
import { readRound, readSnapshot } from "../round-contract/consumer";
import { resolveLines } from "../round-contract/resolution";
import fixed from "./fixtures/fixed.json";
import reels from "./fixtures/reels.json";
import symbols from "./fixtures/symbols.json";
import { readLegacy } from "./legacy-conversion";

const signal = new AbortController().signal;
const encoder = new TextEncoder();

function load(
  fixture: typeof fixed | typeof reels | typeof symbols,
  version: number,
) {
  const raw = " \r\n" + JSON.stringify(fixture.bundle, null, 2) + "\r\n";
  const bytes = encoder.encode(raw);
  const opened = readLegacy(bytes, signal, (path, body) => {
    expect(path).toBe("/api/v" + version + "/replay");
    expect(body).toBe(raw);
    return Promise.resolve(Response.json(fixture.replay));
  });
  return { bytes, opened };
}

describe("legacy conversion", () => {
  it("opens Fixed Payouts v1 and copies its payout study as targets requiring rules", async () => {
    const { bytes, opened } = load(fixed, 1);
    const archive = await opened;
    expect(archive.historical).toMatchObject({
      format: "fixed-payouts",
      replay: { run: { drawBuckets: [1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0] } },
    });
    const result = archive.convert({
      draftId: "fixed-copy",
      stake: "total-wager",
    });
    expect(result.report.status).toBe("needs-authoring");
    expect(result.report.issues).toContainEqual(
      expect.objectContaining({ code: "rules-required" }),
    );
    expect(result.draft).toMatchObject({
      kind: "targets",
      id: "fixed-copy",
      title: "Synthetic fixed",
      source: {
        format: "fixed-payouts",
        gameId: fixed.bundle.gameId,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
      targets: {
        rtpPercent: 25,
        hitPercent: 50,
        payouts: [
          "0",
          "500000",
          "1500000",
          "3000000",
          "7000000",
          "14000000",
          "32000000",
          "65000000",
          "150000000",
        ],
        quotas: { mode: "fixed", counts: [2, 2, 0, 0, 0, 0, 0, 0, 0] },
      },
    });
    expect(result.draft).not.toHaveProperty("linesDefinition");
    expect(result.draft).not.toHaveProperty("shuffledSeeds");
  });

  it("copies Symbols v2 weights, rules, exact ratios and supported amounts without inventing reels", async () => {
    const archive = await load(symbols, 2).opened;
    const result = archive.convert({
      draftId: "weighted-copy",
      stake: "one-stake-per-line",
    });
    expect(result.report.status).toBe("needs-authoring");
    expect(result.report.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "unsupported-source",
        "unsupported-rule",
        "award-not-exact",
      ]),
    );
    expect(result.draft).toMatchObject({
      kind: "grid",
      grid: {
        columns: 5,
        rows: 3,
        source: {
          kind: "weighted",
          weights: [
            { symbolId: "A", weight: 3 },
            { symbolId: "B", weight: 7 },
          ],
        },
      },
      rules: symbols.bundle.spec.model.rules,
      symbols: [
        { id: "A", name: "Cherry", art: "cherry" },
        { id: "B", name: "Lemon", art: "lemon" },
      ],
      awards: [
        {
          symbolId: "A",
          count: 3,
          hundredths: 275,
          totalWagerRatio: "11/12",
          totalWagerMillionths: null,
        },
        {
          symbolId: "A",
          count: 5,
          hundredths: 300,
          totalWagerRatio: "1/1",
          totalWagerMillionths: "1000000",
        },
      ],
      linesDefinition: null,
    });
    const history = archive.historical;
    expect(history.format).toBe("symbols");
    if (history.format !== "symbols")
      throw new Error("Expected original Symbols replay.");
    expect(history.replay.submitted.run.drawKeys).toBe(
      symbols.replay.run.drawKeys,
    );
  });

  it("round-trips short Reel Strips v3 through Lines resolution with exact awards and the original stop zero", async () => {
    const archive = await load(reels, 3).opened;
    const result = archive.convert({
      draftId: "short-reels-copy",
      stake: "one-stake-per-line",
    });
    expect(result.report.status).toBe("ready-for-resolution");
    const draft = result.draft;
    if (draft?.kind !== "grid" || !draft.linesDefinition)
      throw new Error("Expected Lines authoring text.");
    const resolved = await resolveLines(draft.linesDefinition);
    expect(resolved.snapshot.definition.id).toBe("short-reels-copy");
    expect(resolved.snapshot.definition.strips).toEqual([
      ["B", "A", "A"],
      ["A", "B", "A", "B"],
      ["A", "A", "B"],
      ["B", "A", "B"],
      ["A", "B", "B"],
    ]);
    expect(resolved.snapshot.definition.lines.map(({ rows }) => rows)).toEqual([
      [2, 2, 2, 2, 2],
      [0, 0, 0, 0, 0],
    ]);
    expect(
      resolved.snapshot.definition.awards.map(({ amount }) => amount),
    ).toEqual(["1375000", "1500000"]);

    // The top row of these stops starts with three As then a B. The second
    // paid line (row 2) starts with B and loses. The bottom of the first
    // three-stop reel wraps to the original first stop.
    const history = archive.historical;
    if (history.format !== "reel-strips")
      throw new Error("Expected original Reel Strips replay.");
    const model = history.replay.submitted.spec.model;
    const cells = visibleReels(model, [1, 0, 0, 0, 0]);
    expect(returnKey(totalAward(scoreReels(model, cells)), 2)).toBe("11/8");
    expect(() =>
      readRound(history.replay.submitted.run, readSnapshot(resolved.snapshot)),
    ).toThrow("unexpected or missing field");
    const definition = JSON.parse(draft.linesDefinition) as Record<
      string,
      unknown
    >;
    await expect(
      resolveLines(
        JSON.stringify({
          ...definition,
          events: history.replay.submitted.run.drawKeys,
        }),
      ),
    ).rejects.toThrow("unknown resolution field");
  });

  it("reports missing and contradictory stake semantics and preserves byte-identical readable evidence", async () => {
    const { bytes, opened } = load(reels, 3);
    const original = bytes.slice();
    const archive = await opened;
    expect(archive.convert({ draftId: "copy", stake: null })).toMatchObject({
      draft: null,
      report: { status: "blocked", issues: [{ code: "stake-required" }] },
    });
    expect(
      archive.convert({ draftId: "copy", stake: "total-wager" }),
    ).toMatchObject({
      draft: null,
      report: { status: "blocked", issues: [{ code: "stake-mismatch" }] },
    });
    expect(
      archive.convert({
        draftId: reels.bundle.gameId,
        stake: "one-stake-per-line",
      }),
    ).toMatchObject({
      draft: null,
      report: { status: "blocked", issues: [{ code: "invalid-draft-id" }] },
    });
    expect(Buffer.compare(bytes, original)).toBe(0);
    const exported = archive.originalBytes;
    exported.fill(0);
    bytes.fill(0);
    expect(Buffer.compare(archive.originalBytes, original)).toBe(0);
    expect(archive.historical).toMatchObject({
      format: "reel-strips",
      replay: { submitted: { run: { drawKeys: reels.replay.run.drawKeys } } },
    });
  });

  it("rejects an unsupported bundle version before invoking any replay reader", async () => {
    const bytes = encoder.encode(
      JSON.stringify({ ...reels.bundle, bundleVersion: 4 }),
    );
    await expect(
      readLegacy(bytes, signal, () => {
        throw new Error("Unexpected replay dispatch.");
      }),
    ).rejects.toThrow("Unsupported legacy bundle version");
  });
});
