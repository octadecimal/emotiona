// What the volatility profiles and the Target RTP controls do to a payout mix.
// The Targets panel and the chat's proposals both use these.

import {
  fraction,
  lessThan,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import type { LinesAllocationInput } from "../model/lines-allocation";
import { sameValue } from "../model/live-mix";
import {
  MAX_TARGET_RTP,
  MIN_TARGET_RTP,
  buildVolatilityMix,
  rescaleMixRtp,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";

export interface CurrentTargets {
  readonly mix: LinesAllocationInput;
  readonly wager: bigint;
  readonly naturalLimit: boolean;
  /** The mix's RTP, or null while it has unresolved parts. */
  readonly contribution: AllocationFraction | null;
  readonly activeProfile: VolatilityProfileId | null;
}

const DEFAULT_PROFILE_RTP = fraction(96n, 100n);

function activeRtpForProfile(
  contribution: AllocationFraction | null,
): AllocationFraction {
  if (
    contribution &&
    !lessThan(contribution, MIN_TARGET_RTP) &&
    !lessThan(MAX_TARGET_RTP, contribution)
  ) {
    return contribution;
  }
  return DEFAULT_PROFILE_RTP;
}

function sameMinima(
  left: LinesAllocationInput["zero"]["minima"],
  right: LinesAllocationInput["zero"]["minima"],
): boolean {
  return (
    (left?.distinctSeeds ?? undefined) ===
      (right?.distinctSeeds ?? undefined) &&
    (left?.grids ?? undefined) === (right?.grids ?? undefined) &&
    (left?.patterns ?? undefined) === (right?.patterns ?? undefined) &&
    (left?.experiences ?? undefined) === (right?.experiences ?? undefined)
  );
}

function matchesCanonicalProfileMetadata(
  actual: LinesAllocationInput,
  canonical: LinesAllocationInput,
): boolean {
  if (
    actual.zero.share.kind !== canonical.zero.share.kind ||
    !sameMinima(actual.zero.minima, canonical.zero.minima) ||
    actual.ranges.length !== canonical.ranges.length
  ) {
    return false;
  }
  for (let i = 0; i < actual.ranges.length; i++) {
    const a = actual.ranges[i]!;
    const c = canonical.ranges[i]!;
    if (
      a.share.kind !== c.share.kind ||
      !sameMinima(a.minima, c.minima) ||
      a.remainder.share.kind !== c.remainder.share.kind ||
      !sameMinima(a.remainder.minima, c.remainder.minima) ||
      a.exacts.length !== c.exacts.length
    ) {
      return false;
    }
    for (let j = 0; j < a.exacts.length; j++) {
      const ae = a.exacts[j]!;
      const ce = c.exacts[j]!;
      if (
        ae.payout !== ce.payout ||
        ae.share.kind !== ce.share.kind ||
        !sameMinima(ae.minima, ce.minima)
      ) {
        return false;
      }
    }
  }
  return true;
}

function profileOptions({ mix, wager, naturalLimit }: CurrentTargets) {
  return {
    cap: mix.cap,
    wager,
    naturalLimit,
    ...(mix.roundTargets ? { roundTargets: mix.roundTargets } : {}),
  };
}

const payouts = ({ ranges }: LinesAllocationInput) =>
  ranges.flatMap(({ exacts }) => exacts.map(({ payout }) => payout)).join();

/**
 * The mix for a picked profile, or null when it is the one already in use.
 * Throws a RangeError, in words for the designer, when it can't be built.
 */
export function profileMix(
  current: CurrentTargets,
  profileId: VolatilityProfileId,
): {
  readonly mix: LinesAllocationInput;
  readonly rtp: AllocationFraction;
} | null {
  const rtp = activeRtpForProfile(current.contribution);
  const mix = buildVolatilityMix(profileId, rtp, profileOptions(current));
  if (
    current.activeProfile === profileId &&
    current.contribution !== null &&
    sameValue(current.contribution, rtp) &&
    // A game may still have the payouts the profile planned earlier.
    payouts(current.mix) === payouts(mix)
  )
    return null;
  return { mix, rtp };
}

/**
 * The mix at another Target RTP, or null when it already has that RTP. Throws
 * a RangeError, in words for the designer, when it can't be reached.
 */
export function rtpMix(
  current: CurrentTargets,
  nextRtp: AllocationFraction,
): LinesAllocationInput | null {
  const { mix, wager, naturalLimit, contribution, activeProfile } = current;
  let useCanonicalProfile = false;
  if (activeProfile !== null && contribution !== null) {
    try {
      useCanonicalProfile = [false, true].some((earlier) =>
        matchesCanonicalProfileMetadata(
          mix,
          buildVolatilityMix(activeProfile, contribution, {
            ...profileOptions(current),
            earlier,
          }),
        ),
      );
    } catch {
      useCanonicalProfile = false;
    }
  }
  const next =
    useCanonicalProfile && activeProfile !== null
      ? buildVolatilityMix(activeProfile, nextRtp, profileOptions(current))
      : rescaleMixRtp(mix, nextRtp, wager, naturalLimit);
  return contribution !== null && sameValue(contribution, nextRtp)
    ? null
    : next;
}
