import { multiplier } from "../model/live-mix-display";

/** Naming more payouts than this tells the person nothing new. */
const namedAtMost = 4;

/** Payouts in one phrase, such as "50×, 100× or 250×". */
export function payoutNames(payouts: readonly bigint[]) {
  const names = payouts.slice(0, namedAtMost).map(multiplier);
  const rest = payouts.length - names.length;
  if (rest > 0) names.push(`${rest} other ${rest > 1 ? "payouts" : "payout"}`);
  return [names.slice(0, -1).join(", "), names.at(-1)]
    .filter(Boolean)
    .join(" or ");
}

const causes = {
  locks: "of its locks and limits, so loosen those or change its targets",
  steps:
    "its awards move in larger steps, so change those steps or its targets",
  room: "its awards and reels leave no room for that, so add awards or change its targets",
};

export type UnpaidCause = keyof typeof causes;

/** Why a rebalanced game still can't pay some of its planned payouts. */
export function unpaidSentence(payouts: readonly bigint[], cause: UnpaidCause) {
  return `Even rebalanced, this game can't pay ${payoutNames(payouts)} because ${causes[cause]}.`;
}
