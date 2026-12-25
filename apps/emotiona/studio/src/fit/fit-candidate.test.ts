import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveLines } from "../round-contract/resolution";
import {
  buyBonusSharedFeatureNotice,
  fitIdentity,
  resolveGeneticCandidate,
} from "./fit-candidate";
import { fitPresets, priceDiscoveryWeights } from "./fit-ranking";
import {
  defaultGeneticScope,
  fitGeneticSettings,
  geneticPresets,
  priceDiscoveryGeneticScope,
} from "./fit-settings";
import {
  decodeLinesDraft,
  linesAuthoringJson,
  linesMode,
} from "../model/lines-draft";
import { orchardFreeSpins } from "../model/orchard-free-spins";
import { countStops } from "../model/reel-constraints";
import {
  boostAnteTriggerReels,
  defaultAnteBetMode,
  defaultBuyBonusMode,
} from "../model/wager-modes";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());

describe("fit-candidate alternate wager mode apply & hash parity", () => {
  it("applies overridden-reels Ante Bet candidate exclusively to modeOverrides[ante.id] with exact appliedMathHash parity", async () => {
    const ante = defaultAnteBetMode();
    const withAnte = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [ante],
      activeWagerModeId: ante.id,
    });
    const boosted = decodeLinesDraft(boostAnteTriggerReels(withAnte, ante.id));

    const scope = defaultGeneticScope(boosted);
    const settings = fitGeneticSettings(
      boosted,
      scope,
      geneticPresets.quick,
      fitPresets.rtp.weights,
      Array<number>(32).fill(7),
    );

    // Explicit false for every feature section in inheritedFromBase (C3)
    expect(settings.inheritedFromBase).toEqual({
      "free-spins": {
        source: false,
        awards: false,
        lines: false,
        winRules: false,
        gridEffects: false,
      },
    });
    expect(settings.mirrorFeatureSource).toBe(false);

    // Build an expected Ante Bet draft with modified reel 0 counts in modeOverrides[ante.id].reels
    const anteReel0 = boosted.modeOverrides![ante.id]!.reels!.strips[0]!;
    const cherryBefore = countStops(anteReel0, "cherry");
    const lemonBefore = countStops(anteReel0, "lemon");
    expect(cherryBefore).toBeGreaterThan(1);

    // Compute what rebuildStrips produces for +1 lemon, -1 cherry on reel 0
    const nextReel0 = [...anteReel0];
    const lastCherry = nextReel0.lastIndexOf("cherry");
    nextReel0[lastCherry] = "lemon";

    const expectedNext = decodeLinesDraft({
      ...boosted,
      modeOverrides: {
        ...boosted.modeOverrides,
        [ante.id]: {
          ...boosted.modeOverrides?.[ante.id],
          reels: {
            ...boosted.modeOverrides![ante.id]!.reels!,
            strips: [
              nextReel0,
              ...boosted.modeOverrides![ante.id]!.reels!.strips.slice(1),
            ],
          },
        },
      },
    });
    const expectedHash = (await resolveLines(linesAuthoringJson(expectedNext)))
      .mathHash;

    const applied = await resolveGeneticCandidate(
      boosted,
      {
        snapshotHash: expectedHash,
        edits: {
          awards: [],
          counts: [
            { reel: 0, symbolId: "cherry", count: cherryBefore - 1 },
            { reel: 0, symbolId: "lemon", count: lemonBefore + 1 },
          ],
          baseWeights: [],
          featureWeights: [],
          stripArrangements: [],
        },
      },
      settings,
    );

    // Base strips and Free Spins remain 100% untouched
    expect(applied.strips).toEqual(boosted.strips);
    expect(applied.modeOverrides?.["free-spins"]).toEqual(
      boosted.modeOverrides?.["free-spins"],
    );
    // Ante Bet reel override received the edit
    expect(
      countStops(applied.modeOverrides![ante.id]!.reels!.strips[0]!, "lemon"),
    ).toBe(lemonBefore + 1);
    const appliedMathHash = (await resolveLines(linesAuthoringJson(applied)))
      .mathHash;
    expect(appliedMathHash).toBe(expectedHash);
  });

  it("applies inherited-paytable Ante Bet candidate by detaching modeOverrides[ante.id].paytable without mutating Base", async () => {
    const ante = defaultAnteBetMode();
    const draft = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [ante],
      activeWagerModeId: ante.id,
    });
    // Ante Bet initially inherits paytable from Base
    expect(draft.modeOverrides?.[ante.id]?.paytable).toBeUndefined();

    const scope = {
      ...defaultGeneticScope(draft),
      wagerCost: true,
    };
    const settings = fitGeneticSettings(
      draft,
      scope,
      geneticPresets.quick,
      fitPresets.rtp.weights,
      Array<number>(32).fill(9),
    );

    const cherry3 = draft.awards.find(
      (a) => a.symbolId === "cherry" && a.count === 3,
    )!;
    const nextAmount = "400000"; // 0.4x (base is 0.3x, increment 0.1x)
    const nextCost = "1500000"; // 1.5x

    const expectedNext = decodeLinesDraft({
      ...draft,
      wagerModes: [{ ...ante, cost: nextCost }],
      modeOverrides: {
        ...draft.modeOverrides,
        [ante.id]: {
          paytable: {
            awards: draft.awards.map((a) =>
              a.symbolId === "cherry" && a.count === 3
                ? { ...a, multiplier: "0.4" }
                : a,
            ),
            ...(draft.paytable !== undefined && { paytable: draft.paytable }),
          },
        },
      },
    });
    const expectedHash = (await resolveLines(linesAuthoringJson(expectedNext)))
      .mathHash;

    const applied = await resolveGeneticCandidate(
      draft,
      {
        snapshotHash: expectedHash,
        edits: {
          awards: [{ symbolId: "cherry", count: 3, amount: nextAmount }],
          counts: [],
          baseWeights: [],
          featureWeights: [],
          stripArrangements: [],
          wagerCost: nextCost,
        },
      },
      settings,
    );

    // Base paytable & Free Spins stay 100% untouched!
    expect(
      applied.awards.find((a) => a.symbolId === "cherry" && a.count === 3)
        ?.multiplier,
    ).toBe(cherry3.multiplier);
    expect(applied.modeOverrides?.["free-spins"]).toEqual(
      draft.modeOverrides?.["free-spins"],
    );
    // Ante Bet paytable override and cost updated cleanly
    expect(
      applied.modeOverrides?.[ante.id]?.paytable?.awards.find(
        (a) => a.symbolId === "cherry" && a.count === 3,
      )?.multiplier,
    ).toBe("0.4");
    expect(applied.wagerModes?.find((m) => m.id === ante.id)?.cost).toBe(
      nextCost,
    );
    // Base 1x hash is unchanged, while Ante Bet hash matches candidate.snapshotHash!
    expect(
      (await resolveLines(linesAuthoringJson(applied, linesMode.id))).mathHash,
    ).toBe(
      (await resolveLines(linesAuthoringJson(draft, linesMode.id))).mathHash,
    );
    expect((await resolveLines(linesAuthoringJson(applied))).mathHash).toBe(
      expectedHash,
    );
  });

  it("applies Buy Bonus wagerCost-only edit with no shared-feature notice and exact hash parity", async () => {
    const ante = defaultAnteBetMode();
    const buyFs = defaultBuyBonusMode("free-spins");
    const draft = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [ante, buyFs],
      activeWagerModeId: buyFs.id,
    });

    const scope = priceDiscoveryGeneticScope(draft);
    const settings = fitGeneticSettings(
      draft,
      scope,
      geneticPresets.quick,
      priceDiscoveryWeights,
      Array<number>(32).fill(3),
    );
    expect(settings.wagerCost).toBeDefined();
    expect(settings.awards).toEqual([]);
    expect(settings.counts).toEqual([]);

    const wagerOnlyEdits = {
      awards: [],
      counts: [],
      baseWeights: [],
      featureWeights: [],
      stripArrangements: [],
      wagerCost: "85000000",
    };
    expect(buyBonusSharedFeatureNotice(draft, wagerOnlyEdits)).toBeUndefined();

    const expectedNext = decodeLinesDraft({
      ...draft,
      wagerModes: [ante, { ...buyFs, cost: "85000000" }],
    });
    const expectedHash = (await resolveLines(linesAuthoringJson(expectedNext)))
      .mathHash;

    const applied = await resolveGeneticCandidate(
      draft,
      { snapshotHash: expectedHash, edits: wagerOnlyEdits },
      settings,
    );
    expect(applied.wagerModes?.find((m) => m.id === buyFs.id)?.cost).toBe(
      "85000000",
    );
    expect(applied.awards).toEqual(draft.awards);
    expect(applied.strips).toEqual(draft.strips);
    expect((await resolveLines(linesAuthoringJson(applied))).mathHash).toBe(
      expectedHash,
    );

    const id = await fitIdentity(applied);
    expect(id.mathHash).toBe(expectedHash);
  });

  it("reports shared-feature notice when Buy Bonus candidate edits shared feature mechanics", async () => {
    const ante = defaultAnteBetMode();
    const buyFs = defaultBuyBonusMode("free-spins");
    const draft = decodeLinesDraft({
      ...orchardFreeSpins,
      wagerModes: [ante, buyFs],
      activeWagerModeId: buyFs.id,
    });

    const mechEdits = {
      awards: [],
      counts: [],
      baseWeights: [],
      featureWeights: [{ symbolId: "star", weight: 8 }],
      stripArrangements: [],
    };
    expect(buyBonusSharedFeatureNotice(draft, mechEdits)).toEqual([
      "Base (1×)",
      "Ante Bet (1.25×)",
    ]);

    const scope = defaultGeneticScope(draft);
    const settings = fitGeneticSettings(
      draft,
      scope,
      geneticPresets.quick,
      fitPresets.rtp.weights,
      Array<number>(32).fill(5),
    );
    const expectedNext = decodeLinesDraft({
      ...draft,
      modeOverrides: {
        ...draft.modeOverrides,
        "free-spins": {
          ...draft.modeOverrides?.["free-spins"],
          reels: {
            ...draft.modeOverrides!["free-spins"]!.reels!,
            cellWeights: draft.modeOverrides![
              "free-spins"
            ]!.reels!.cellWeights!.map(([id, w]) =>
              id === "star" ? ([id, 8] as const) : ([id, w] as const),
            ),
          },
        },
      },
    });
    const expectedHash = (await resolveLines(linesAuthoringJson(expectedNext)))
      .mathHash;

    const applied = await resolveGeneticCandidate(
      draft,
      { snapshotHash: expectedHash, edits: mechEdits },
      settings,
    );
    expect((await resolveLines(linesAuthoringJson(applied))).mathHash).toBe(
      expectedHash,
    );
  });
});
