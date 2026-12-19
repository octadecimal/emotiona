import { baseWager } from "../round-contract/composed";
import type { MaximumReturnPolicy } from "../round-contract/maximum-return";
import { activeWagerMode } from "../studio-preview/wager-modes";
import type { DraftWagerMode } from "../studio-preview/wager-modes";
import { fraction } from "./allocation-fraction";
import type { LinesAllocationInput } from "./lines-allocation";
import { buildDefaultWagerMix } from "./volatility-profiles";

export interface WagerTargetsDraftShape {
  readonly targets: LinesAllocationInput;
  readonly wagerModes?: readonly DraftWagerMode[];
  readonly activeWagerModeId?: string;
  readonly wagerTargets?: Readonly<Record<string, LinesAllocationInput>>;
  readonly maximumReturnPolicy?: MaximumReturnPolicy;
}

export interface ActiveTargetsResolution {
  readonly active: DraftWagerMode | undefined;
  readonly wager: bigint;
  readonly mix: LinesAllocationInput;
  readonly isCustom: boolean;
  readonly isDefaulted: boolean;
  readonly capWarning: string | undefined;
}

const DEFAULT_WAGER_RTP = fraction(96n, 100n);

export function resolveActiveTargets(
  draft: WagerTargetsDraftShape,
): ActiveTargetsResolution {
  const active = activeWagerMode(draft);
  if (!active) {
    return {
      active: undefined,
      wager: baseWager,
      mix: draft.targets,
      isCustom: false,
      isDefaulted: false,
      capWarning: undefined,
    };
  }
  const wager = BigInt(active.cost);
  const saved = draft.wagerTargets?.[active.id];
  if (saved) {
    return {
      active,
      wager,
      mix: saved,
      isCustom: true,
      isDefaulted: false,
      capWarning: undefined,
    };
  }
  try {
    const defaultMix = buildDefaultWagerMix(
      draft.targets.cap,
      wager,
      DEFAULT_WAGER_RTP,
      {
        naturalLimit: draft.maximumReturnPolicy?.kind === "natural-limit",
      },
    );
    return {
      active,
      wager,
      mix: defaultMix,
      isCustom: false,
      isDefaulted: true,
      capWarning: undefined,
    };
  } catch (error) {
    return {
      active,
      wager,
      mix: draft.targets,
      isCustom: false,
      isDefaulted: false,
      capWarning:
        error instanceof RangeError
          ? error.message
          : "Current payout cap cannot support 96% RTP for this wager mode.",
    };
  }
}

export function withActiveTargets<Draft extends WagerTargetsDraftShape>(
  draft: Draft,
  nextTargets: LinesAllocationInput,
): Draft {
  const active = activeWagerMode(draft);
  if (!active) {
    return { ...draft, targets: nextTargets };
  }
  return {
    ...draft,
    wagerTargets: {
      ...draft.wagerTargets,
      [active.id]: nextTargets,
    },
  };
}
