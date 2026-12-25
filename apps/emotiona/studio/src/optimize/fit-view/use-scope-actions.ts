import { awardUnits } from "../../round-contract/resolution-exact";
import type { FitStrategy } from "../../fit/fit-session";
import {
  DEFAULT_CONFIRM_ROUNDS,
  DEFAULT_HIT_TOLERANCE_PPM,
  DEFAULT_RTP_TOLERANCE_PPM,
  defaultWagerCostBounds,
  geneticPresets,
} from "../../fit/fit-settings";
import type {
  GeneticConfigInput,
  GeneticScope,
  ModeGeneticScope,
  WagerCostBoundsInput,
} from "../../fit/fit-settings";
import type { LinesDraft } from "../../model/lines-draft";
import { parseWagerMultipleToMicros } from "../../model/wager-modes";
import type { FitSession, InspectorMode } from "./policy";

export function useScopeActions({
  actions,
  currentDraft,
  geneticScope,
  geneticConfig,
  activeRunning,
  applying,
  setInspectorMode,
}: {
  actions: FitSession;
  currentDraft: LinesDraft;
  geneticScope: GeneticScope;
  geneticConfig: GeneticConfigInput;
  activeRunning: boolean;
  applying: boolean;
  setInspectorMode: (mode: InspectorMode) => void;
}) {
  const handleStrategySwitch = (next: FitStrategy) => {
    if (activeRunning || applying) return;
    actions.setStrategy(next);
    setInspectorMode("tuning");
  };

  const handleGeneToggle = (
    field:
      | "awards"
      | "reelCounts"
      | "baseWeights"
      | "featureWeights"
      | "stripArrangement"
      | "ruleAwards"
      | "gridRefillWeights"
      | "gridCollectWeights"
      | "freeSpinsRules"
      | "wagerCost",
    checked: boolean,
  ) => {
    const { paytableSymbolId, ...restScope } = geneticScope;
    const defaultBounds =
      field === "wagerCost" && checked && !geneticScope.wagerCostBounds
        ? defaultWagerCostBounds(currentDraft)
        : undefined;
    const next: GeneticScope = {
      ...restScope,
      ...(field !== "awards" &&
        paytableSymbolId !== undefined && { paytableSymbolId }),
      [field]: checked,
      ...(defaultBounds !== undefined && { wagerCostBounds: defaultBounds }),
      // Enforce mutual exclusion between Base reel counts and Reel arrangement
      ...(field === "reelCounts" && checked ? { stripArrangement: false } : {}),
      ...(field === "stripArrangement" && checked ? { reelCounts: false } : {}),
    };
    actions.setGeneticScope(next);
  };

  const handleWagerCostBoundChange = (
    field: keyof WagerCostBoundsInput,
    rawText: string,
  ) => {
    const base =
      geneticScope.wagerCostBounds ?? defaultWagerCostBounds(currentDraft);
    if (!base) return;
    let parsed: string | null = null;
    if (field === "increment") {
      const cleaned = rawText.trim().replace(/[×x]$/iu, "").trim();
      if (/^(?:\d+(?:\.\d{1,6})?|\.\d{1,6})$/u.test(cleaned)) {
        try {
          const val = BigInt(awardUnits([cleaned], "exact"));
          if (val > 0n) parsed = val.toString();
        } catch {
          parsed = null;
        }
      }
    } else {
      parsed = parseWagerMultipleToMicros(rawText);
    }
    if (!parsed) return;
    actions.setGeneticScope({
      ...geneticScope,
      wagerCost: true,
      wagerCostBounds: {
        ...base,
        [field]: parsed,
      },
    });
  };

  const handleModeGeneToggle = (
    modeId: string,
    field: keyof ModeGeneticScope,
    checked: boolean,
  ) => {
    const existingMode = geneticScope.modeScopes?.[modeId] ?? {};
    const nextMode: ModeGeneticScope = {
      ...existingMode,
      [field]: checked,
      ...(field === "reelCounts" && checked ? { stripArrangement: false } : {}),
      ...(field === "stripArrangement" && checked ? { reelCounts: false } : {}),
    };
    actions.setGeneticScope({
      ...geneticScope,
      modeScopes: {
        ...(geneticScope.modeScopes ?? {}),
        [modeId]: nextMode,
      },
    });
  };

  const handlePresetPick = (key: keyof typeof geneticPresets) => {
    actions.setGeneticConfig(geneticPresets[key], { customTargetStop: false });
  };

  const handleKnobChange = (
    field: keyof GeneticConfigInput,
    raw: number,
    min: number,
    max: number,
  ) => {
    if (!Number.isFinite(raw)) return;
    const clamped = Math.max(min, Math.min(max, Math.round(raw)));
    actions.setGeneticConfig({
      ...geneticConfig,
      preset: geneticConfig.targetStop ? "until-target" : "custom",
      [field]: clamped,
    });
  };

  const handleTargetStopToggle = (metric: "rtp" | "hit", enabled: boolean) => {
    const current = geneticConfig.targetStop;
    if (!current) return;
    const next = {
      ...(metric === "rtp"
        ? enabled
          ? {
              rtpTolerancePpm:
                current.rtpTolerancePpm ?? DEFAULT_RTP_TOLERANCE_PPM,
            }
          : {}
        : current.rtpTolerancePpm !== undefined
          ? { rtpTolerancePpm: current.rtpTolerancePpm }
          : {}),
      ...(metric === "hit"
        ? enabled
          ? {
              hitTolerancePpm:
                current.hitTolerancePpm ?? DEFAULT_HIT_TOLERANCE_PPM,
            }
          : {}
        : current.hitTolerancePpm !== undefined
          ? { hitTolerancePpm: current.hitTolerancePpm }
          : {}),
      confirmRounds: current.confirmRounds ?? DEFAULT_CONFIRM_ROUNDS,
    };
    if (
      next.rtpTolerancePpm === undefined &&
      next.hitTolerancePpm === undefined
    ) {
      return;
    }
    actions.setGeneticConfig(
      { ...geneticConfig, targetStop: next },
      { customTargetStop: true },
    );
  };

  const handleTargetToleranceChange = (
    metric: "rtp" | "hit",
    ppValue: number,
  ) => {
    const current = geneticConfig.targetStop;
    if (!current || !Number.isFinite(ppValue)) return;
    const minPpm = metric === "rtp" ? 100 : 500;
    const ppm = Math.max(
      minPpm,
      Math.min(50_000, Math.round(ppValue * 10_000)),
    );
    actions.setGeneticConfig(
      {
        ...geneticConfig,
        targetStop: {
          ...current,
          ...(metric === "rtp"
            ? { rtpTolerancePpm: ppm }
            : { hitTolerancePpm: ppm }),
        },
      },
      { customTargetStop: true },
    );
  };

  const handleConfirmRoundsChange = (raw: number) => {
    const current = geneticConfig.targetStop;
    if (!current || !Number.isFinite(raw)) return;
    const clamped = Math.max(32_000, Math.min(512_000, Math.round(raw)));
    actions.setGeneticConfig(
      {
        ...geneticConfig,
        targetStop: { ...current, confirmRounds: clamped },
      },
      { customTargetStop: true },
    );
  };

  return {
    handleStrategySwitch,
    handleGeneToggle,
    handleWagerCostBoundChange,
    handleModeGeneToggle,
    handlePresetPick,
    handleKnobChange,
    handleTargetStopToggle,
    handleTargetToleranceChange,
    handleConfirmRoundsChange,
  };
}

export type ScopeActions = ReturnType<typeof useScopeActions>;
