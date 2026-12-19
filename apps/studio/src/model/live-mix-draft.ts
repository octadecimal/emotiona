import type { AllocationShare, LinesAllocationInput } from "./lines-allocation";
import { checkedMix } from "./live-mix";
import { starterMix, wagerUnits } from "./live-mix-starter";
import { copyMinima } from "./allocation-diversity";
import { decodeRoundTargets } from "./round-target-intent";

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value))
    throw new RangeError("Expected a payout allocation.");
  return value as Record<string, unknown>;
}

function integer(value: unknown) {
  if (typeof value !== "bigint")
    throw new RangeError("Expected an exact integer.");
  return value;
}

function ratio(input: unknown) {
  const { numerator, denominator } = record(input);
  return { numerator: integer(numerator), denominator: integer(denominator) };
}

function share(input: unknown): AllocationShare {
  const { kind, value } = record(input);
  if (kind !== "locked" && kind !== "flexible")
    throw new RangeError("Expected a locked or flexible allocation share.");
  return { kind, value: ratio(value) };
}

function bucket(wire: Record<string, unknown>): LinesAllocationInput["zero"] {
  return {
    share: share(wire.share),
    // copyMinima validates both the keys and the integer counts.
    minima: wire.minima === undefined ? {} : copyMinima(record(wire.minima)),
  };
}

export function decodeMix(
  input: unknown,
  wager: bigint = wagerUnits,
): LinesAllocationInput {
  if (input === undefined) return checkedMix(starterMix, undefined, wager);
  const wire = record(input);
  if (!Array.isArray(wire.ranges))
    throw new RangeError("Expected payout ranges.");
  const ranges = Array.from(wire.ranges, (value: unknown) => {
    const range = record(value);
    if (!Array.isArray(range.exacts))
      throw new RangeError("Expected exact payouts.");
    const remainder = record(range.remainder);
    return {
      ...bucket(range),
      lower: integer(range.lower),
      upper: integer(range.upper),
      exacts: Array.from(range.exacts, (value: unknown) => {
        const exact = record(value);
        return { ...bucket(exact), payout: integer(exact.payout) };
      }),
      remainder: {
        ...bucket(remainder),
        ...(remainder.mean === undefined
          ? {}
          : { mean: ratio(remainder.mean) }),
      },
    };
  });
  const zero = bucket(record(wire.zero));
  if (zero.share.kind !== "locked")
    throw new RangeError("The no-win share must stay locked.");
  const roundTargets = decodeRoundTargets(wire.roundTargets);
  return checkedMix(
    {
      cap: integer(wire.cap),
      zero,
      ranges,
      ...(roundTargets.length ? { roundTargets } : {}),
    },
    undefined,
    wager,
  );
}
