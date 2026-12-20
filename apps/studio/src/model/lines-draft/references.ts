import type { GridEffectsConfigV8 } from "../../round-contract/grid-effects";
import type { WinRules } from "../../round-contract/win-rules";
import { revertAllSections } from "../mode-overrides";
import type { ModeOverride, ModeWinRules } from "../mode-overrides";
import { remapPayRules } from "../paytable-model";
import type { PaytableSettings } from "../paytable-model";
import { assertSymbolRemapCounts } from "../reel-constraints";
import { cleanupOrphanedWagerModes } from "../wager-modes";
import { withModeSectionError } from "./decode-modes";
import { holdSpinModeId, weightRange } from "./types";
import type { LinesAward, LinesDraft, SymbolSetting } from "./types";

export function withoutFreeSpins(draft: LinesDraft): LinesDraft {
  const modeId = draft.freeSpins?.modeId ?? "free-spins";
  const cleaned = revertAllSections(draft, modeId);
  const next = { ...cleaned };
  if (next.autoFreeSpinsWinRules) {
    if (next.holdSpin) {
      next.autoHoldSpinWinRules = true;
    } else if (next.gridEffects) {
      next.autoGridEffectsWinRules = true;
    } else {
      delete next.winRules;
    }
  }
  delete next.autoFreeSpinsWinRules;
  delete next.freeSpins;
  return cleanupOrphanedWagerModes(next);
}

export function withoutHoldSpin(draft: LinesDraft): LinesDraft {
  const modeId = draft.holdSpin?.modeId ?? holdSpinModeId;
  const cleaned = revertAllSections(draft, modeId);
  const next = { ...cleaned };
  if (next.autoHoldSpinWinRules) {
    if (next.freeSpins) {
      next.autoFreeSpinsWinRules = true;
    } else if (next.gridEffects) {
      next.autoGridEffectsWinRules = true;
    } else {
      delete next.winRules;
    }
  }
  delete next.autoHoldSpinWinRules;
  delete next.holdSpin;
  if (next.freeSpins?.priority !== undefined) {
    const nextFreeSpins = { ...next.freeSpins };
    delete nextFreeSpins.priority;
    next.freeSpins = nextFreeSpins;
  }
  return cleanupOrphanedWagerModes(next);
}

export function withoutGridEffects(draft: LinesDraft): LinesDraft {
  const next = { ...draft };
  if (next.autoGridEffectsWinRules) {
    if (next.freeSpins) {
      next.autoFreeSpinsWinRules = true;
    } else if (next.holdSpin) {
      next.autoHoldSpinWinRules = true;
    } else {
      delete next.winRules;
    }
  }
  delete next.autoGridEffectsWinRules;
  delete next.gridEffects;
  return next;
}

function winRulesReferencesSymbol(
  winRules: WinRules | ModeWinRules | undefined,
  id: string,
): boolean {
  if (!winRules) return false;
  return (
    winRules.wilds.some(
      (wild) => wild.symbolId === id || wild.excludes.includes(id),
    ) ||
    winRules.multipliers.some((multiplier) => multiplier.symbolId === id) ||
    winRules.rules.some((rule) => rule.symbols.includes(id))
  );
}

function gridEffectsReferencesSymbol(
  gridEffects: GridEffectsConfigV8 | null | undefined,
  id: string,
): boolean {
  if (!gridEffects) return false;
  return (
    (gridEffects.refill ?? []).some(([symbol]) => symbol === id) ||
    gridEffects.actions.some(
      ({ select }) => select.kind === "symbol" && select.id === id,
    )
  );
}

export function symbolReferences(draft: LinesDraft, id: string) {
  const stops = draft.strips.map((strip) =>
    strip.flatMap((symbolId, index) => (symbolId === id ? [index + 1] : [])),
  );
  let stopCount = stops.reduce((sum, reel) => sum + reel.length, 0);
  const awards: LinesAward[] = draft.awards.filter(
    ({ symbolId }) => symbolId === id,
  );
  if (draft.modeOverrides) {
    for (const override of Object.values(draft.modeOverrides)) {
      if (override.reels) {
        for (const strip of override.reels.strips) {
          for (const symbolId of strip) {
            if (symbolId === id) stopCount += 1;
          }
        }
      }
      if (override.paytable) {
        for (const award of override.paytable.awards) {
          if (award.symbolId === id) awards.push(award);
        }
      }
    }
  }
  return {
    stops,
    awards,
    stopCount,
  };
}

export function changeSymbolParticipation(
  draft: LinesDraft,
  id: string,
  action: "disable" | "delete",
  replacement: string,
): LinesDraft {
  if (draft.freeSpins?.symbolId === id)
    throw new Error(
      "Choose another Free Spins trigger symbol before removing this one.",
    );
  if (draft.holdSpin?.symbolId === id)
    throw new Error(
      "Choose another Hold & Spin trigger symbol before removing this one.",
    );
  if (gridEffectsReferencesSymbol(draft.gridEffects, id))
    throw new Error(
      "Remove this symbol from Grid Effects before disabling or deleting it.",
    );
  if (winRulesReferencesSymbol(draft.winRules, id))
    throw new Error(
      "Remove references to disabled symbols in Win Rules first.",
    );
  if (draft.modeOverrides) {
    for (const [modeId, override] of Object.entries(draft.modeOverrides)) {
      if (gridEffectsReferencesSymbol(override.gridEffects, id))
        throw new Error(
          `[${modeId} · gridEffects] Remove this symbol from Grid Effects before disabling or deleting it.`,
        );
      if (winRulesReferencesSymbol(override.winRules, id))
        throw new Error(
          `[${modeId} · winRules] Remove references to disabled symbols in Win Rules first.`,
        );
      if (
        override.reels?.lockedStops?.some(
          ({ reel, stop }) => override.reels?.strips[reel]?.[stop] === id,
        )
      )
        throw new Error(
          `[${modeId} · reels] Unlock this symbol's reel stops before removing it.`,
        );
      if (override.reels) {
        withModeSectionError(modeId, "reels", () =>
          assertSymbolRemapCounts(
            {
              symbols: draft.symbols,
              strips: override.reels!.strips,
              ...(override.reels!.reelConstraints !== undefined && {
                reelConstraints: override.reels!.reelConstraints,
              }),
            },
            id,
            replacement,
          ),
        );
      }
    }
  }

  const { stopCount, awards } = symbolReferences(draft, id);
  if (
    draft.lockedStops?.some(
      ({ reel, stop }) => draft.strips[reel]?.[stop] === id,
    )
  )
    throw new Error("Unlock this symbol's reel stops before removing it.");
  assertSymbolRemapCounts(draft, id, replacement);

  const hasReplacement =
    replacement !== id &&
    draft.symbols.some((item) => item.id === replacement && item.enabled);
  if ((stopCount > 0 || awards.length > 0) && !hasReplacement)
    throw new Error(
      "Choose an enabled replacement for the reel stops and awards.",
    );

  const symbols = draft.symbols.flatMap((item) => {
    if (item.id !== id) return [item];
    return action === "disable" ? [{ ...item, enabled: false }] : [];
  });
  const sources = {
    cellWeights:
      draft.cellWeights?.filter(([symbolId]) => symbolId !== id) ?? [],
    reelWeights:
      draft.reelWeights?.map(({ reel, rows }) => ({
        reel,
        rows: rows.filter(({ symbolId }) => symbolId !== id),
      })) ?? [],
  };

  function remapAwardsAndPaytable(
    modeAwards: readonly LinesAward[],
    modePaytable: PaytableSettings | undefined,
  ) {
    const modeHits = modeAwards.filter(({ symbolId }) => symbolId === id);
    if (modeHits.length === 0) {
      return {
        awards: modeAwards,
        ...(modePaytable !== undefined && {
          paytable: remapPayRules(
            modePaytable,
            id,
            replacement,
            new Set(),
            action,
          ),
        }),
      };
    }
    const occupied = new Set(
      modeAwards
        .filter(({ symbolId }) => symbolId === replacement)
        .map(({ count }) => count),
    );
    const moved = new Set(
      modeHits
        .filter(({ count }) => !occupied.has(count))
        .map(({ count }) => count),
    );
    return {
      awards: modeAwards.flatMap((award) => {
        if (award.symbolId !== id) return [award];
        return occupied.has(award.count)
          ? []
          : [{ ...award, symbolId: replacement }];
      }),
      ...(modePaytable !== undefined && {
        paytable: remapPayRules(modePaytable, id, replacement, moved, action),
      }),
    };
  }

  let nextOverrides: Record<string, ModeOverride> | undefined;
  if (draft.modeOverrides) {
    nextOverrides = {};
    for (const [modeId, override] of Object.entries(draft.modeOverrides)) {
      const updatedOverride: {
        -readonly [K in keyof ModeOverride]?: ModeOverride[K];
      } = { ...override };
      if (override.reels) {
        updatedOverride.reels = {
          ...override.reels,
          strips: override.reels.strips.map((strip) =>
            strip.map((value) => (value === id ? replacement : value)),
          ),
          cellWeights:
            override.reels.cellWeights?.filter(
              ([symbolId]) => symbolId !== id,
            ) ?? [],
          reelWeights:
            override.reels.reelWeights?.map(({ reel, rows }) => ({
              reel,
              rows: rows.filter(({ symbolId }) => symbolId !== id),
            })) ?? [],
        };
      }
      if (override.paytable) {
        updatedOverride.paytable = remapAwardsAndPaytable(
          override.paytable.awards,
          override.paytable.paytable,
        );
      }
      nextOverrides[modeId] = updatedOverride;
    }
  }

  const basePay = remapAwardsAndPaytable(draft.awards, draft.paytable);
  return {
    ...draft,
    ...sources,
    symbols,
    strips: draft.strips.map((strip) =>
      strip.map((value) => (value === id ? replacement : value)),
    ),
    awards: basePay.awards,
    ...(basePay.paytable !== undefined && { paytable: basePay.paytable }),
    ...(nextOverrides !== undefined && { modeOverrides: nextOverrides }),
  };
}

export function autoSetting(
  value: number,
  range: typeof weightRange,
): SymbolSetting {
  return { ...range, value, policy: "Auto" };
}
