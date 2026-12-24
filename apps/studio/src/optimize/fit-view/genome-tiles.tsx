import { awardUnits } from "../../round-contract/resolution-exact";
import { multiplier } from "../../model/live-mix-display";
import type { GeneticCandidateEdits } from "../../fit/fit-candidate";
import {
  featureIndependentWeights,
  modeLabel,
  resolveModeDraft,
} from "../../model/mode-overrides";
import {
  defaultWagerCostBounds,
  fitCountScope,
  geneticGeneSupport,
} from "../../fit/fit-settings";
import type { FitScope, GeneticScope } from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { readPayCell } from "../../model/paytable-model";
import { countStops, reelConstraints } from "../../model/reel-constraints";
import { cellWeightRows } from "../../model/reel-source";
import { activeWagerMode } from "../../model/wager-modes";
import { symbolName, countGeneticEdits } from "./policy";

interface GenomeTile {
  readonly key: string;
  readonly kind: "aw" | "rl" | "wt";
  readonly kindLabel: string;
  readonly name: string;
  readonly baseVal: number;
  readonly currentVal: number;
  readonly minVal: number;
  readonly maxVal: number;
  readonly unit: "×" | "st" | "w" | "sp";
  readonly changed: boolean;
  readonly flash?: "c" | "m" | undefined;
}

export const emptyGeneticEdits: GeneticCandidateEdits = {
  awards: [],
  counts: [],
  baseWeights: [],
  featureWeights: [],
  stripArrangements: [],
};

export function buildGenomeTiles(
  draft: LinesDraft,
  scope: GeneticScope,
  edits: GeneticCandidateEdits,
  flashedGenes?: ReadonlyMap<string, "c" | "m">,
): {
  readonly tiles: readonly GenomeTile[];
  readonly totalUnlocked: number;
  readonly totalEvolved: number;
  readonly awardCount: number;
  readonly reelCount: number;
  readonly weightCount: number;
  readonly weightLabel: string;
  readonly hasFeatureWeights: boolean;
} {
  const support = geneticGeneSupport(draft);
  const activeWager = activeWagerMode(draft);
  const baseView =
    activeWager?.kind === "ante-bet"
      ? resolveModeDraft(draft, activeWager.id).draft
      : draft;
  const awardTiles: GenomeTile[] = [];
  const reelTiles: GenomeTile[] = [];
  const weightTiles: GenomeTile[] = [];

  const awardEditMap = new Map<string, number>();
  for (const a of edits.awards) {
    awardEditMap.set(
      `${a.symbolId}:${a.count}`,
      Number(BigInt(a.amount)) / 1_000_000,
    );
  }
  const countEditMap = new Map<string, number>();
  for (const c of edits.counts) {
    countEditMap.set(`${c.reel}:${c.symbolId}`, c.count);
  }
  const baseWeightEditMap = new Map<string, number>();
  for (const w of edits.baseWeights) {
    baseWeightEditMap.set(w.symbolId, w.weight);
  }
  const featureWeightEditMap = new Map<string, number>();
  for (const w of edits.featureWeights) {
    featureWeightEditMap.set(w.symbolId, w.weight);
  }
  const ruleAwardEditMap = new Map<string, number>();
  for (const r of edits.ruleAwards ?? []) {
    ruleAwardEditMap.set(
      `${r.ruleId}:${r.count}`,
      Number(BigInt(r.amount)) / 1_000_000,
    );
  }
  const gridRefillEditMap = new Map<string, number>();
  for (const w of edits.gridRefillWeights ?? []) {
    gridRefillEditMap.set(w.symbolId, w.weight);
  }
  const gridCollectEditMap = new Map<string, number>();
  for (const w of edits.gridCollectWeights ?? []) {
    gridCollectEditMap.set(`${w.actionId}:${w.amount}`, w.weight);
  }

  // 1. Awards
  if (scope.awards && support.awards) {
    for (const award of baseView.awards) {
      if (scope.paytableSymbolId && award.symbolId !== scope.paytableSymbolId)
        continue;
      const { rule, increment, policy } = readPayCell(baseView, {
        symbolId: award.symbolId,
        count: award.count,
      });
      if (policy === "Locked") continue;
      const baseVal =
        Number(BigInt(awardUnits([award.multiplier], "exact"))) / 1_000_000;
      const step = Number(BigInt(awardUnits([increment], "exact"))) / 1_000_000;
      const minVal = rule?.min
        ? Number(BigInt(awardUnits([rule.min], "exact"))) / 1_000_000
        : Math.max(step, baseVal * 0.4);
      const maxVal = rule?.max
        ? Number(BigInt(awardUnits([rule.max], "exact"))) / 1_000_000
        : Math.max(baseVal * 1.8, baseVal + step * 10);
      const editKey = `${award.symbolId}:${award.count}`;
      const currentVal = awardEditMap.get(editKey) ?? baseVal;
      const flashKey = `aw:${award.symbolId}:${award.count}`;
      awardTiles.push({
        key: flashKey,
        kind: "aw",
        kindLabel: "Award",
        name: `${symbolName(baseView, award.symbolId)} ${award.count}×`,
        baseVal,
        currentVal,
        minVal,
        maxVal: Math.max(maxVal, currentVal, baseVal + 0.1),
        unit: "×",
        changed: Math.abs(currentVal - baseVal) > 1e-6,
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  // 1b. Non-line Win Rules awards
  if (scope.ruleAwards && support.ruleAwards) {
    for (const rule of baseView.winRules?.rules ?? []) {
      if (rule.kind === "line") continue;
      for (const award of rule.awards) {
        const baseVal = Number(BigInt(award.amount)) / 1_000_000;
        const currentVal =
          ruleAwardEditMap.get(`${rule.id}:${award.count}`) ?? baseVal;
        const minVal = Math.max(0.1, baseVal * 0.25);
        const maxVal = Math.max(baseVal * 4, currentVal, baseVal + 0.1);
        const flashKey = `ra:${rule.id}:${award.count}`;
        awardTiles.push({
          key: flashKey,
          kind: "aw",
          kindLabel: "Rule",
          name: `${rule.id} ${award.count}×`,
          baseVal,
          currentVal,
          minVal,
          maxVal,
          unit: "×",
          changed: Math.abs(currentVal - baseVal) > 1e-6,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }
  }

  // 2. Reel counts (or strip arrangements)
  if (scope.reelCounts && support.reelCounts && !scope.stripArrangement) {
    const countScope: FitScope =
      scope.reel !== undefined
        ? { kind: "reel", reel: scope.reel }
        : { kind: "all", awards: false, reels: true };
    const { included } = fitCountScope(baseView, countScope);
    for (const reel of included) {
      const strip = baseView.strips[reel] ?? [];
      const fixedCounts = reelConstraints(baseView, reel).counts;
      const locks = (baseView.lockedStops ?? []).filter((l) => l.reel === reel);
      for (const sym of baseView.symbols) {
        if (
          !sym.enabled ||
          sym.weight.policy === "Locked" ||
          fixedCounts.some((f) => f.symbolId === sym.id)
        )
          continue;
        const baseVal = countStops(strip, sym.id);
        const editKey = `${reel}:${sym.id}`;
        const currentVal = countEditMap.get(editKey) ?? baseVal;
        const minVal = locks.filter((l) => strip[l.stop] === sym.id).length;
        const maxVal = Math.max(baseVal + 4, currentVal, strip.length);
        const flashKey = `rl:${reel}:${sym.id}`;
        reelTiles.push({
          key: flashKey,
          kind: "rl",
          kindLabel: "Reel",
          name: `R${reel + 1} ${sym.name}`,
          baseVal,
          currentVal,
          minVal,
          maxVal,
          unit: "st",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }
  } else if (scope.stripArrangement && support.stripArrangement) {
    const targetReels =
      scope.reel !== undefined
        ? [scope.reel]
        : baseView.strips.map((_, i) => i);
    for (const reel of targetReels) {
      const baseLen = baseView.strips[reel]?.length ?? 12;
      const patch = edits.stripArrangements.find(
        (entry) => entry.reel === reel,
      )?.patch;
      const changedStops = patch?.stops.length ?? 0;
      const flashKey = `ar:${reel}`;
      reelTiles.push({
        key: flashKey,
        kind: "rl",
        kindLabel: "Strip",
        name: `Reel ${reel + 1} strip`,
        baseVal: baseLen,
        currentVal: patch?.length ?? baseLen,
        minVal: Math.max(1, baseLen - 4),
        maxVal: baseLen + 4,
        unit: "st",
        changed:
          changedStops > 0 || (patch !== undefined && patch.length !== baseLen),
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  // 3. Base or Free Spins cell weights, Grid Effects weights, Free Spins rules
  const useFeatureWeights = scope.featureWeights && support.featureWeights;
  const useBaseWeights = scope.baseWeights && support.baseWeights;
  const useGridRefill =
    Boolean(scope.gridRefillWeights) && support.gridRefillWeights;
  const useGridCollect =
    Boolean(scope.gridCollectWeights) && support.gridCollectWeights;
  const useFreeSpinsRules =
    Boolean(scope.freeSpinsRules) && support.freeSpinsRules;
  const weightLabel = useFeatureWeights
    ? "Free Spins weights"
    : useBaseWeights
      ? "Base weights"
      : useGridRefill
        ? "Refill"
        : useGridCollect
          ? "Coins"
          : useFreeSpinsRules
            ? "Free Spins rules"
            : "Base weights";
  if (useFeatureWeights) {
    const rows = featureIndependentWeights(draft) ?? [];
    for (const [id, baseVal] of rows) {
      const sym = draft.symbols.find((s) => s.id === id);
      if (!sym?.enabled || sym.weight.policy === "Locked") continue;
      const currentVal = featureWeightEditMap.get(id) ?? baseVal;
      const minVal =
        sym.weight.policy === "Bounded" ? (sym.weight.min ?? 1) : 1;
      const maxVal =
        sym.weight.policy === "Bounded"
          ? (sym.weight.max ?? 60)
          : Math.max(60, baseVal, currentVal);
      const flashKey = `wt:${id}`;
      weightTiles.push({
        key: flashKey,
        kind: "wt",
        kindLabel: "Free Spins",
        name: `Free Spins · ${sym.name}`,
        baseVal,
        currentVal,
        minVal,
        maxVal,
        unit: "w",
        changed: currentVal !== baseVal,
        flash: flashedGenes?.get(flashKey),
      });
    }
  } else if (useBaseWeights) {
    const rows = cellWeightRows(baseView) ?? [];
    for (const [id, baseVal] of rows) {
      const sym = baseView.symbols.find((s) => s.id === id);
      if (!sym?.enabled || sym.weight.policy === "Locked") continue;
      const currentVal = baseWeightEditMap.get(id) ?? baseVal;
      const minVal =
        sym.weight.policy === "Bounded" ? (sym.weight.min ?? 1) : 1;
      const maxVal =
        sym.weight.policy === "Bounded"
          ? (sym.weight.max ?? 60)
          : Math.max(60, baseVal, currentVal);
      const flashKey = `bw:${id}`;
      weightTiles.push({
        key: flashKey,
        kind: "wt",
        kindLabel: "Base",
        name: `Base · ${sym.name}`,
        baseVal,
        currentVal,
        minVal,
        maxVal,
        unit: "w",
        changed: currentVal !== baseVal,
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  if (useGridRefill) {
    for (const [id, baseVal] of baseView.gridEffects?.refill ?? []) {
      const sym = baseView.symbols.find((s) => s.id === id);
      if (sym?.weight.policy === "Locked") continue;
      const currentVal = gridRefillEditMap.get(id) ?? baseVal;
      const minVal =
        sym?.weight.policy === "Bounded" ? Math.max(1, sym.weight.min) : 1;
      const maxVal =
        sym?.weight.policy === "Bounded"
          ? Math.max(sym.weight.max, baseVal, currentVal)
          : Math.max(60, baseVal * 3, currentVal);
      const flashKey = `gr:${id}`;
      weightTiles.push({
        key: flashKey,
        kind: "wt",
        kindLabel: "Refill",
        name: `Refill ${sym?.name ?? id}`,
        baseVal,
        currentVal,
        minVal,
        maxVal,
        unit: "w",
        changed: currentVal !== baseVal,
        flash: flashedGenes?.get(flashKey),
      });
    }
  }

  if (useGridCollect) {
    for (const action of baseView.gridEffects?.actions ?? []) {
      if (action.kind !== "collect" || !action.values) continue;
      for (const [amount, baseVal] of action.values) {
        const currentVal =
          gridCollectEditMap.get(`${action.id}:${amount}`) ?? baseVal;
        const flashKey = `gc:${action.id}:${amount}`;
        weightTiles.push({
          key: flashKey,
          kind: "wt",
          kindLabel: "Coin",
          name: `Coin ${multiplier(BigInt(amount))}`,
          baseVal,
          currentVal,
          minVal: 1,
          maxVal: Math.max(20, baseVal * 3, currentVal),
          unit: "w",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }
  }

  if (useFreeSpinsRules && draft.freeSpins) {
    const fs = draft.freeSpins;
    const fsEdits = edits.freeSpinsRules;
    const fsFields: readonly {
      key: string;
      name: string;
      baseVal: number;
      currentVal: number;
      minVal: number;
      maxVal: number;
      unit: "sp" | "×";
    }[] = [
      {
        key: "fs:initialSpins",
        name: "Initial spins",
        baseVal: fs.initialSpins,
        currentVal: fsEdits?.initialSpins ?? fs.initialSpins,
        minVal: Math.max(1, Math.floor(fs.initialSpins / 2)),
        maxVal: Math.max(fs.initialSpins + 6, fs.initialSpins * 2),
        unit: "sp",
      },
      {
        key: "fs:retriggerSpins",
        name: "Retrigger spins",
        baseVal: fs.retriggerSpins,
        currentVal: fsEdits?.retriggerSpins ?? fs.retriggerSpins,
        minVal: Math.max(1, Math.floor(fs.retriggerSpins / 2)),
        maxVal: Math.max(fs.retriggerSpins + 4, fs.retriggerSpins * 2),
        unit: "sp",
      },
      {
        key: "fs:initialMultiplier",
        name: "Start mult",
        baseVal: fs.initialMultiplier,
        currentVal: fsEdits?.initialMultiplier ?? fs.initialMultiplier,
        minVal: 1,
        maxVal: Math.max(
          fs.initialMultiplier,
          Math.min(
            16,
            Math.max(fs.initialMultiplier + 3, fs.initialMultiplier * 2),
          ),
        ),
        unit: "×",
      },
      {
        key: "fs:multiplierIncrement",
        name: "Mult step",
        baseVal: fs.multiplierIncrement,
        currentVal: fsEdits?.multiplierIncrement ?? fs.multiplierIncrement,
        minVal: 0,
        maxVal: Math.max(
          fs.multiplierIncrement,
          Math.min(
            8,
            Math.max(fs.multiplierIncrement + 2, fs.multiplierIncrement * 2),
          ),
        ),
        unit: "×",
      },
    ];
    for (const f of fsFields) {
      weightTiles.push({
        key: f.key,
        kind: "wt",
        kindLabel: "Free Spins rule",
        name: f.name,
        baseVal: f.baseVal,
        currentVal: f.currentVal,
        minVal: f.minVal,
        maxVal: Math.max(f.maxVal, f.currentVal),
        unit: f.unit,
        changed: f.currentVal !== f.baseVal,
        flash: flashedGenes?.get(f.key),
      });
    }
  }

  if (scope.wagerCost && support.wagerCost) {
    const activeWager = activeWagerMode(draft);
    if (activeWager) {
      const bounds = scope.wagerCostBounds ?? defaultWagerCostBounds(draft);
      const baseVal = Number(BigInt(activeWager.cost)) / 1_000_000;
      const currentVal =
        edits.wagerCost !== undefined
          ? Number(BigInt(edits.wagerCost)) / 1_000_000
          : baseVal;
      const minVal = bounds
        ? Number(BigInt(bounds.min)) / 1_000_000
        : Math.max(1, baseVal * 0.25);
      const maxVal = bounds
        ? Number(BigInt(bounds.max)) / 1_000_000
        : Math.max(baseVal * 2, currentVal);
      weightTiles.push({
        key: "wc:cost",
        kind: "wt",
        kindLabel: "Cost",
        name: `${activeWager.label} cost`,
        baseVal,
        currentVal,
        minVal,
        maxVal: Math.max(maxVal, currentVal, baseVal + 0.05),
        unit: "×",
        changed: Math.abs(currentVal - baseVal) > 1e-6,
        flash: flashedGenes?.get("wc:cost"),
      });
    }
  }

  // 4. Per-mode feature genes keyed by modeId
  const topFsModeId = draft.freeSpins?.modeId;
  for (const [modeId, modeSupport] of Object.entries(support.modes)) {
    const modeScope = scope.modeScopes?.[modeId];
    if (!modeScope) continue;
    const modeDraft = resolveModeDraft(draft, modeId).draft;
    const modeEdits = edits.modes?.[modeId];
    const tag =
      modeId === "free-spins"
        ? "Free Spins"
        : modeId === "hold-spin"
          ? "Hold & Spin"
          : modeLabel(draft, modeId);
    const isTopFs = topFsModeId === modeId;

    if (modeScope.awards && modeSupport.awards) {
      const mAwardMap = new Map<string, number>();
      for (const a of modeEdits?.awards ?? []) {
        mAwardMap.set(
          `${a.symbolId}:${a.count}`,
          Number(BigInt(a.amount)) / 1_000_000,
        );
      }
      for (const award of modeDraft.awards) {
        const { rule, increment, policy } = readPayCell(modeDraft, {
          symbolId: award.symbolId,
          count: award.count,
        });
        if (policy === "Locked") continue;
        const baseVal =
          Number(BigInt(awardUnits([award.multiplier], "exact"))) / 1_000_000;
        const step =
          Number(BigInt(awardUnits([increment], "exact"))) / 1_000_000;
        const minVal = rule?.min
          ? Number(BigInt(awardUnits([rule.min], "exact"))) / 1_000_000
          : Math.max(step, baseVal * 0.4);
        const maxVal = rule?.max
          ? Number(BigInt(awardUnits([rule.max], "exact"))) / 1_000_000
          : Math.max(baseVal * 1.8, baseVal + step * 10);
        const currentVal =
          mAwardMap.get(`${award.symbolId}:${award.count}`) ?? baseVal;
        const flashKey = `m:${modeId}:aw:${award.symbolId}:${award.count}`;
        awardTiles.push({
          key: flashKey,
          kind: "aw",
          kindLabel: `${tag} Award`,
          name: `${tag} ${symbolName(draft, award.symbolId)} ${award.count}×`,
          baseVal,
          currentVal,
          minVal,
          maxVal: Math.max(maxVal, currentVal, baseVal + 0.1),
          unit: "×",
          changed: Math.abs(currentVal - baseVal) > 1e-6,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (
      modeScope.reelCounts &&
      modeSupport.reelCounts &&
      !modeScope.stripArrangement
    ) {
      const mCountMap = new Map<string, number>();
      for (const c of modeEdits?.counts ?? []) {
        mCountMap.set(`${c.reel}:${c.symbolId}`, c.count);
      }
      const { included } = fitCountScope(modeDraft, {
        kind: "all",
        awards: false,
        reels: true,
      });
      for (const reel of included) {
        const strip = modeDraft.strips[reel] ?? [];
        const fixedCounts = reelConstraints(modeDraft, reel).counts;
        const locks = (modeDraft.lockedStops ?? []).filter(
          (l) => l.reel === reel,
        );
        for (const sym of modeDraft.symbols) {
          if (
            !sym.enabled ||
            sym.weight.policy === "Locked" ||
            fixedCounts.some((f) => f.symbolId === sym.id)
          )
            continue;
          const baseVal = countStops(strip, sym.id);
          const currentVal = mCountMap.get(`${reel}:${sym.id}`) ?? baseVal;
          const minVal = locks.filter((l) => strip[l.stop] === sym.id).length;
          const maxVal = Math.max(baseVal + 4, currentVal, strip.length);
          const flashKey = `m:${modeId}:rl:${reel}:${sym.id}`;
          reelTiles.push({
            key: flashKey,
            kind: "rl",
            kindLabel: `${tag} Reel`,
            name: `${tag} R${reel + 1} ${sym.name}`,
            baseVal,
            currentVal,
            minVal,
            maxVal,
            unit: "st",
            changed: currentVal !== baseVal,
            flash: flashedGenes?.get(flashKey),
          });
        }
      }
    } else if (modeScope.stripArrangement && modeSupport.stripArrangement) {
      for (const [reel, strip] of modeDraft.strips.entries()) {
        const baseLen = strip.length;
        const patch = modeEdits?.stripArrangements?.find(
          (entry) => entry.reel === reel,
        )?.patch;
        const flashKey = `m:${modeId}:ar:${reel}`;
        reelTiles.push({
          key: flashKey,
          kind: "rl",
          kindLabel: `${tag} Strip`,
          name: `${tag} R${reel + 1} strip`,
          baseVal: baseLen,
          currentVal: patch?.length ?? baseLen,
          minVal: Math.max(1, baseLen - 4),
          maxVal: baseLen + 4,
          unit: "st",
          changed:
            (patch?.stops.length ?? 0) > 0 ||
            (patch !== undefined && patch.length !== baseLen),
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (
      modeScope.weights &&
      modeSupport.weights &&
      !(isTopFs && useFeatureWeights)
    ) {
      const mWeightMap = new Map<string, number>();
      for (const w of modeEdits?.weights ?? []) {
        mWeightMap.set(w.symbolId, w.weight);
      }
      for (const [id, baseVal] of cellWeightRows(modeDraft) ?? []) {
        const sym = modeDraft.symbols.find((s) => s.id === id);
        if (!sym?.enabled || sym.weight.policy === "Locked") continue;
        const currentVal = mWeightMap.get(id) ?? baseVal;
        const minVal =
          sym.weight.policy === "Bounded" ? (sym.weight.min ?? 1) : 1;
        const maxVal =
          sym.weight.policy === "Bounded"
            ? (sym.weight.max ?? 60)
            : Math.max(60, baseVal, currentVal);
        const flashKey = `m:${modeId}:wt:${id}`;
        weightTiles.push({
          key: flashKey,
          kind: "wt",
          kindLabel: `${tag} Weight`,
          name: `${tag} ${sym.name}`,
          baseVal,
          currentVal,
          minVal,
          maxVal,
          unit: "w",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (modeScope.gridRefillWeights && modeSupport.gridRefillWeights) {
      const mRefillMap = new Map<string, number>();
      for (const w of modeEdits?.gridRefillWeights ?? []) {
        mRefillMap.set(w.symbolId, w.weight);
      }
      for (const [id, baseVal] of modeDraft.gridEffects?.refill ?? []) {
        const sym = modeDraft.symbols.find((s) => s.id === id);
        if (sym?.weight.policy === "Locked") continue;
        const currentVal = mRefillMap.get(id) ?? baseVal;
        const flashKey = `m:${modeId}:gr:${id}`;
        weightTiles.push({
          key: flashKey,
          kind: "wt",
          kindLabel: `${tag} Refill`,
          name: `${tag} Refill ${sym?.name ?? id}`,
          baseVal,
          currentVal,
          minVal: 1,
          maxVal: Math.max(60, baseVal * 3, currentVal),
          unit: "w",
          changed: currentVal !== baseVal,
          flash: flashedGenes?.get(flashKey),
        });
      }
    }

    if (modeScope.gridCoinWeights && modeSupport.gridCoinWeights) {
      const mCoinMap = new Map<string, number>();
      for (const w of modeEdits?.gridCoinWeights ?? []) {
        mCoinMap.set(`${w.actionId}:${w.amount}`, w.weight);
      }
      for (const action of modeDraft.gridEffects?.actions ?? []) {
        if (
          (action.kind !== "collect" && action.kind !== "lock") ||
          !action.values
        )
          continue;
        for (const [amount, baseVal] of action.values) {
          const currentVal = mCoinMap.get(`${action.id}:${amount}`) ?? baseVal;
          const flashKey = `m:${modeId}:gc:${action.id}:${amount}`;
          weightTiles.push({
            key: flashKey,
            kind: "wt",
            kindLabel: `${tag} Coin`,
            name: `${tag} ${multiplier(BigInt(amount))}`,
            baseVal,
            currentVal,
            minVal: 1,
            maxVal: Math.max(20, baseVal * 3, currentVal),
            unit: "w",
            changed: currentVal !== baseVal,
            flash: flashedGenes?.get(flashKey),
          });
        }
      }
    }

    if (
      modeScope.holdSpinRules &&
      modeSupport.holdSpinRules &&
      draft.holdSpin &&
      draft.holdSpin.modeId === modeId
    ) {
      const hs = draft.holdSpin;
      const hsEdits = modeEdits?.holdSpinRules;
      const hsFields: {
        key: string;
        name: string;
        baseVal: number;
        currentVal: number;
        minVal: number;
        maxVal: number;
        unit: "sp" | "×";
      }[] = [
        {
          key: `m:${modeId}:hs:initialSpins`,
          name: "H&S spins",
          baseVal: hs.initialSpins,
          currentVal: hsEdits?.initialSpins ?? hs.initialSpins,
          minVal: Math.max(1, hs.initialSpins - 1),
          maxVal: Math.max(hs.initialSpins, Math.min(16, hs.initialSpins + 3)),
          unit: "sp",
        },
      ];
      if (hs.fullGridBonus !== undefined) {
        const baseBonus = Number(BigInt(hs.fullGridBonus)) / 1_000_000;
        const curBonus =
          hsEdits?.fullGridBonus !== undefined
            ? Number(BigInt(hsEdits.fullGridBonus)) / 1_000_000
            : baseBonus;
        hsFields.push({
          key: `m:${modeId}:hs:fullGridBonus`,
          name: "Full-grid bonus",
          baseVal: baseBonus,
          currentVal: curBonus,
          minVal: Math.max(1, baseBonus * 0.25),
          maxVal: Math.max(baseBonus * 4, curBonus),
          unit: "×",
        });
      }
      const multiplierMatters =
        hs.multiplyCoins === true ||
        hs.initialMultiplier > 1 ||
        hs.multiplierIncrement > 0 ||
        modeDraft.awards.length > 0;
      if (multiplierMatters) {
        hsFields.push({
          key: `m:${modeId}:hs:initialMultiplier`,
          name: "H&S start mult",
          baseVal: hs.initialMultiplier,
          currentVal: hsEdits?.initialMultiplier ?? hs.initialMultiplier,
          minVal: 1,
          maxVal: Math.max(
            hs.initialMultiplier,
            Math.min(
              16,
              Math.max(hs.initialMultiplier + 3, hs.initialMultiplier * 2),
            ),
          ),
          unit: "×",
        });
        hsFields.push({
          key: `m:${modeId}:hs:multiplierIncrement`,
          name: "H&S mult step",
          baseVal: hs.multiplierIncrement,
          currentVal: hsEdits?.multiplierIncrement ?? hs.multiplierIncrement,
          minVal: 0,
          maxVal: Math.max(
            hs.multiplierIncrement,
            Math.min(
              8,
              Math.max(hs.multiplierIncrement + 2, hs.multiplierIncrement * 2),
            ),
          ),
          unit: "×",
        });
      }
      for (const f of hsFields) {
        weightTiles.push({
          key: f.key,
          kind: "wt",
          kindLabel: "H&S Rule",
          name: f.name,
          baseVal: f.baseVal,
          currentVal: f.currentVal,
          minVal: f.minVal,
          maxVal: Math.max(f.maxVal, f.currentVal),
          unit: f.unit,
          changed: Math.abs(f.currentVal - f.baseVal) > 1e-6,
          flash: flashedGenes?.get(f.key),
        });
      }
    }
  }

  const allTiles = [...awardTiles, ...reelTiles, ...weightTiles];
  const totalUnlocked = allTiles.length;
  const totalEvolved = countGeneticEdits(edits);

  // Select up to 10 key tiles with balanced representation across Awards, Reels, and Weights,
  // prioritizing mutated genes inside each group so `All` always showcases multi-layer evolution.
  const picked: GenomeTile[] = [];
  const seen = new Set<string>();
  const addTile = (tile: GenomeTile) => {
    if (seen.has(tile.key) || picked.length >= 10) return;
    seen.add(tile.key);
    picked.push(tile);
  };

  const changedAwards = awardTiles.filter((t) => t.changed);
  const changedReels = reelTiles.filter((t) => t.changed);
  const changedWeights = weightTiles.filter((t) => t.changed);

  for (const tile of changedAwards.slice(0, 4)) addTile(tile);
  for (const tile of changedReels.slice(0, 3)) addTile(tile);
  for (const tile of changedWeights.slice(0, 3)) addTile(tile);
  for (const tile of allTiles) {
    if (tile.changed) addTile(tile);
  }
  // Fill balanced defaults across enabled groups up to 10 tiles
  const buckets = [
    awardTiles.slice(0, 4),
    reelTiles.slice(0, 2),
    weightTiles.slice(0, 4),
  ];
  for (const bucket of buckets) {
    for (const tile of bucket) addTile(tile);
  }
  for (const tile of allTiles) addTile(tile);

  return {
    tiles: picked,
    totalUnlocked,
    totalEvolved,
    awardCount: awardTiles.length,
    reelCount: reelTiles.length,
    weightCount: weightTiles.length,
    weightLabel,
    hasFeatureWeights: useFeatureWeights,
  };
}

export function formatGeneValue(tile: GenomeTile, val: number) {
  if (tile.unit === "×") {
    return `${Number.isInteger(val) ? val.toFixed(1) : val.toFixed(1)}×`;
  }
  if (tile.unit === "st") return `${Math.round(val)}st`;
  if (tile.unit === "sp") return `${Math.round(val)}sp`;
  return `${Math.round(val)}`;
}

export function formatGeneDelta(tile: GenomeTile) {
  const diff = Number((tile.currentVal - tile.baseVal).toFixed(1));
  const sign = diff > 0 ? "+" : "";
  if (tile.unit === "×") return `${sign}${diff.toFixed(1)}`;
  return `${sign}${Math.round(diff)}`;
}
