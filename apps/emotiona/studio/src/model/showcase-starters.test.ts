import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { retainedOutcomesFloor } from "../generation/generate";
import { resolveLines, resolveLinesMath } from "../round-contract/resolution";
import { symbolVectors } from "../showcase/symbol-vectors";
import { buildAllocationLedger } from "./lines-allocation";
import { resolveGeneticCandidate } from "../fit/fit-candidate";
import { decodeGeneticEdits } from "../fit/fit-service";
import {
  defaultGeneticScope,
  fitGeneticSettings,
  geneticGeneSupport,
} from "../fit/fit-settings";
import type { GeneticConfigInput } from "../fit/fit-settings";
import { decodeLinesDraft, linesAuthoringJson } from "./lines-draft";
import { enabledModes, resolveModeDraft } from "./mode-overrides";
import {
  cascadeTemple,
  prismClusters,
  showcaseStarters,
  solarWays,
  vaultHoldSpin,
} from "./showcase-starters";
import type { ShowcaseStarterId } from "./showcase-starters";

const fixturesDir = resolve(
  import.meta.dirname,
  "../../../../../libs/emotiona/contract/tests/fixtures",
);

const pinnedMathHashes: Readonly<Record<ShowcaseStarterId, string>> = {
  "solar-ways":
    "4b487c78f1ebf523576d84cd48cf9dc2e02e1df9bded0f0a25efcefd60c60acc",
  "cascade-temple":
    "2f49705adbc0df842a3752785949e29033445f45d5878a0e9ca1611cdab6976c",
  "prism-clusters":
    "cb30cf7feb000ad0b27ed13f8f8a13171e3be7f60ee4fdcc29e58880d4225971",
  "vault-hold-spin":
    "dfd2bcbd934d9ed54399174399b892bc37d0a911e5d7270861fc1c19864e1db8",
};

const sampleSeed = Array.from({ length: 32 }, (_, index) => (index + 1) & 0xff);
const defaultPriority = { rtp: 10, hit: 5, edits: 1, diversity: 2 };
const smallGaConfig: GeneticConfigInput = {
  preset: "quick",
  generations: 2,
  populationSize: 6,
  trainingRounds: 32,
  holdoutRounds: 256,
  holdoutTopK: 3,
};

describe("Evaluator 8 Showcase Starters", () => {
  const entries = Object.entries(showcaseStarters) as [
    ShowcaseStarterId,
    (typeof showcaseStarters)[ShowcaseStarterId],
  ][];

  it("matches every golden Rust contract fixture byte-for-byte", () => {
    for (const [id, starter] of entries) {
      const goldenPath = resolve(fixturesDir, `${id}.json`);
      const golden = JSON.stringify(
        JSON.parse(readFileSync(goldenPath, "utf8")),
      );
      expect(linesAuthoringJson(starter), `${id} golden parity`).toBe(golden);
    }
  });

  it("resolves all four starters through Evaluator 8 with pinned Rust mathHash parity", async () => {
    for (const [id, starter] of entries) {
      const authoring = linesAuthoringJson(starter);
      const syncResolved = resolveLinesMath(authoring);
      expect(syncResolved.evaluatorVersion).toBe(8);
      expect(syncResolved.composed).toBeDefined();

      const resolved = await resolveLines(authoring);
      expect(resolved.mathHash, `${id} pinned mathHash`).toBe(
        pinnedMathHashes[id],
      );
    }
  });

  it("round-trips through decodeLinesDraft with exact 96.00% RTP targets and Preview floor <= 512", () => {
    for (const [id, starter] of entries) {
      const decoded = decodeLinesDraft(structuredClone(starter));
      expect(
        linesAuthoringJson(decoded),
        `${id} decoded authoring parity`,
      ).toBe(linesAuthoringJson(starter));

      const ledger = buildAllocationLedger(decoded.targets);
      expect(ledger.unresolved.numerator, `${id} unresolved`).toBe(0n);
      expect(ledger.contribution, `${id} exact 96% RTP`).toEqual({
        numerator: 24n,
        denominator: 25n,
      });
      expect(ledger.zero.probability, `${id} 65% zero`).toEqual({
        numerator: 13n,
        denominator: 20n,
      });
      for (const range of ledger.ranges) {
        expect(
          range.remainder.probability.numerator,
          `${id} exact targets (remainder 0)`,
        ).toBe(0n);
      }
      expect(
        retainedOutcomesFloor(decoded.targets),
        `${id} retainedOutcomesFloor`,
      ).toBeLessThanOrEqual(512);
    }
  });

  it("exposes custom SVG vectors for every starter symbol icon without touching Orchard or adding fox", () => {
    for (const orchardIcon of ["🍒", "🍋", "🔔", "⭐", "💎", "7️⃣"]) {
      expect(symbolVectors[orchardIcon]).toBeDefined();
    }
    expect(symbolVectors["🦊"]).toBeUndefined();

    for (const [id, starter] of entries) {
      for (const symbol of starter.symbols) {
        expect(
          symbolVectors[symbol.icon],
          `${id} symbol ${symbol.id} (${symbol.icon}) vector`,
        ).toBeDefined();
      }
    }
  });

  it("configures Solar 243 Ways with tiered Ways, 2x Wilds, and Sticky-Wild Free Spins", () => {
    expect(enabledModes(solarWays).map((m) => m.id)).toEqual([
      "base",
      "free-spins",
    ]);
    expect(solarWays.winRules?.rules.every((r) => r.kind === "ways")).toBe(
      true,
    );
    expect(solarWays.winRules?.rules.length).toBe(3);
    expect(solarWays.winRules?.wilds).toEqual([
      { symbolId: "sun", excludes: ["eclipse"], ownPay: false },
    ]);
    expect(solarWays.winRules?.multipliers).toEqual([
      { symbolId: "sun", factor: 2, scope: "substitution" },
    ]);

    const fs = resolveModeDraft(solarWays, "free-spins");
    expect(fs.overridden).toEqual({
      reels: true,
      paytable: false,
      lines: false,
      winRules: false,
      gridEffects: true,
    });
    expect(fs.draft.gridEffects).toEqual({
      repeat: "none",
      limit: 0,
      actions: [
        {
          id: "sticky-sun",
          kind: "hold",
          select: { kind: "symbol", id: "sun" },
          scope: "feature",
        },
      ],
    });
    expect(fs.draft.gridEffects?.refill).toBeUndefined();
  });

  it("configures Cascade Temple with tumble cascades, accumulated Free Spins, and per-mode strip + paytable overrides", () => {
    expect(enabledModes(cascadeTemple).map((m) => m.id)).toEqual([
      "base",
      "free-spins",
    ]);
    expect(cascadeTemple.gridEffects?.repeat).toBe("cascade");
    expect(cascadeTemple.gridEffects?.limit).toBe(4);
    expect(cascadeTemple.freeSpins).toMatchObject({
      modeId: "free-spins",
      symbolId: "orb",
      timing: "accumulated",
      initialMultiplier: 1,
      multiplierIncrement: 1,
      stepOn: "cascade",
    });
    expect(
      cascadeTemple.symbols.find((symbol) => symbol.id === "orb"),
    ).toMatchObject({
      id: "orb",
      name: "Relic Orb",
      icon: "🔮",
    });
    expect(cascadeTemple.freeSpins?.resetPerSpin).toBeUndefined();

    const fs = resolveModeDraft(cascadeTemple, "free-spins");
    expect(fs.overridden).toEqual({
      reels: true,
      paytable: true,
      lines: false,
      winRules: false,
      gridEffects: false,
    });
    expect(fs.draft.gridEffects?.repeat).toBe("cascade");
  });

  it("configures Prism Clusters with orthogonal Cluster Pays and Mystery -> Collect -> Refill cascades", () => {
    expect(enabledModes(prismClusters).map((m) => m.id)).toEqual(["base"]);
    expect(
      prismClusters.winRules?.rules.every(
        (r) =>
          r.kind === "cluster" &&
          r.adjacency === "orthogonal" &&
          r.minimum === 4,
      ),
    ).toBe(true);
    for (const rule of prismClusters.winRules?.rules ?? []) {
      for (let i = 1; i < rule.awards.length; i += 1) {
        const prev = rule.awards[i - 1];
        const curr = rule.awards[i];
        expect(prev).toBeDefined();
        expect(curr).toBeDefined();
        if (prev && curr) {
          expect(
            BigInt(curr.amount),
            `${rule.id} count ${curr.count} strictly ascending`,
          ).toBeGreaterThan(BigInt(prev.amount));
        }
      }
    }
    expect(prismClusters.gridEffects?.repeat).toBe("cascade");
    expect(prismClusters.gridEffects?.limit).toBe(3);
    expect(prismClusters.gridEffects?.actions.map((a) => a.kind)).toEqual([
      "mystery",
      "collect",
      "refill",
    ]);
    expect(
      prismClusters.gridEffects?.refill?.some(([sym]) => sym === "mystery"),
    ).toBe(false);
  });

  it("configures Vault Hold & Spin with empty feature paytable, zeroed base weights, blank count locks, and atomic coin lock", () => {
    expect(enabledModes(vaultHoldSpin).map((m) => m.id)).toEqual([
      "base",
      "hold-spin",
    ]);
    expect(
      vaultHoldSpin.symbols.every((symbol) => symbol.weight.policy === "Auto"),
    ).toBe(true);
    expect(
      vaultHoldSpin.awards.some(
        (award) => award.symbolId === "coin" || award.symbolId === "blank",
      ),
    ).toBe(false);
    expect(vaultHoldSpin.reelConstraints).toHaveLength(5);
    for (const constraint of vaultHoldSpin.reelConstraints ?? []) {
      expect(constraint.counts).toContainEqual({ symbolId: "blank", count: 0 });
    }
    expect(vaultHoldSpin.holdSpin).toMatchObject({
      modeId: "hold-spin",
      symbolId: "coin",
      initialSpins: 3,
      carryTriggerHolds: true,
      initialMultiplier: 1,
      multiplierIncrement: 0,
    });
    expect(vaultHoldSpin.holdSpin?.multiplyCoins).toBeUndefined();

    const hs = resolveModeDraft(vaultHoldSpin, "hold-spin");
    expect(hs.overridden).toEqual({
      reels: true,
      paytable: true,
      lines: false,
      winRules: false,
      gridEffects: true,
    });
    expect(hs.draft.awards).toEqual([]);
    expect(hs.draft.source).toBe("independent");
    const weightMap = new Map(hs.draft.cellWeights);
    for (const baseOnly of ["key", "shield", "vault", "diamond", "crown"]) {
      expect(weightMap.get(baseOnly)).toBe(0);
    }
    expect(weightMap.get("coin")).toBeGreaterThan(0);
    expect(weightMap.get("blank")).toBeGreaterThan(0);
    expect(hs.draft.gridEffects).toEqual({
      repeat: "none",
      limit: 0,
      actions: [
        {
          id: "lock-coins",
          kind: "lock",
          select: { kind: "symbol", id: "coin" },
          values: [
            ["1000000", 5],
            ["2000000", 3],
            ["5000000", 1],
          ],
          scope: "feature",
        },
      ],
    });
    expect(hs.draft.gridEffects?.refill).toBeUndefined();
  });

  it("emits exact golden fitGeneticSettings wire payloads and reproduces Rust mutated champion mathHash parity", async () => {
    for (const [id, starter] of entries) {
      const support = geneticGeneSupport(starter);
      expect(support.blockedReason, `${id} unblocked`).toBeUndefined();

      const baseScope = defaultGeneticScope(starter);
      const expandedScope = {
        ...baseScope,
        ...(support.gridCollectWeights && { gridCollectWeights: true }),
        ...(support.freeSpinsRules && { freeSpinsRules: true }),
        ...(baseScope.modeScopes && {
          modeScopes: Object.fromEntries(
            Object.entries(baseScope.modeScopes).map(([modeId, ms]) => [
              modeId,
              {
                ...ms,
                ...(support.modes[modeId]?.holdSpinRules && {
                  holdSpinRules: true,
                }),
              },
            ]),
          ),
        }),
      };

      const settings = fitGeneticSettings(
        starter,
        expandedScope,
        smallGaConfig,
        defaultPriority,
        sampleSeed,
      );
      expect(settings.targetRtp).toBe("960000");
      expect(settings.targetHitPpm).toBe(350_000);

      const goldenOptimizerPath = resolve(fixturesDir, `${id}.optimizer.json`);
      const goldenOptimizer = JSON.stringify(
        JSON.parse(readFileSync(goldenOptimizerPath, "utf8")),
      );
      expect(JSON.stringify(settings), `${id} optimizer wire parity`).toBe(
        goldenOptimizer,
      );

      if (id === "solar-ways") {
        expect(settings.ruleAwards?.length).toBeGreaterThan(0);
        expect(settings.freeSpinsRules).toBeDefined();
        expect(
          settings.modeGenes?.["free-spins"]?.counts?.length,
        ).toBeGreaterThan(0);
        expect(settings.inheritedFromBase?.["free-spins"]).toMatchObject({
          source: false,
          gridEffects: false,
        });
      } else if (id === "cascade-temple") {
        expect(settings.awards.length).toBeGreaterThan(0);
        expect(settings.gridRefillWeights).toBeDefined();
        expect(settings.freeSpinsRules).toBeDefined();
        expect(
          settings.modeGenes?.["free-spins"]?.awards?.length,
        ).toBeGreaterThan(0);
        expect(
          settings.modeGenes?.["free-spins"]?.counts?.length,
        ).toBeGreaterThan(0);
      } else if (id === "prism-clusters") {
        expect(settings.ruleAwards?.length).toBeGreaterThan(0);
        expect(settings.gridRefillWeights).toBeDefined();
        expect(settings.gridCollectWeights?.length).toBeGreaterThan(0);
      } else if (id === "vault-hold-spin") {
        expect(settings.countLocks).toHaveLength(5);
        expect(settings.modeGenes?.["hold-spin"]?.awards).toBeUndefined();
        expect(settings.modeGenes?.["hold-spin"]?.weights).toBeDefined();
        expect(settings.modeGenes?.["hold-spin"]?.weights?.bounds).toHaveLength(
          7,
        );
        expect(settings.modeGenes?.["hold-spin"]?.gridCoinWeights?.length).toBe(
          1,
        );
        expect(
          settings.modeGenes?.["hold-spin"]?.holdSpinRules?.initialSpins,
        ).toBeDefined();
        expect(
          settings.modeGenes?.["hold-spin"]?.holdSpinRules?.fullGridBonus,
        ).toBeDefined();
        expect(
          settings.modeGenes?.["hold-spin"]?.holdSpinRules?.initialMultiplier,
        ).toBeUndefined();
        expect(
          settings.modeGenes?.["hold-spin"]?.holdSpinRules?.multiplierIncrement,
        ).toBeUndefined();
      }

      // Apply Rust GeneticSearch's deterministic mutated champion edits in TypeScript
      // and verify byte-identical mathHash === snapshotHash.
      const championPath = resolve(fixturesDir, `${id}.champion.json`);
      const rawChampion = JSON.parse(readFileSync(championPath, "utf8")) as {
        snapshotHash: string;
        edits: unknown;
      };
      const edits = decodeGeneticEdits(rawChampion.edits);
      const mutatedDraft = await resolveGeneticCandidate(
        starter,
        { snapshotHash: rawChampion.snapshotHash, edits },
        settings,
      );
      const mutatedResolved = await resolveLines(
        linesAuthoringJson(mutatedDraft),
      );
      expect(
        mutatedResolved.mathHash,
        `${id} mutated champion TS<->Rust mathHash parity`,
      ).toBe(rawChampion.snapshotHash);
      expect(mutatedResolved.mathHash).not.toBe(pinnedMathHashes[id]);
    }
  });
});
