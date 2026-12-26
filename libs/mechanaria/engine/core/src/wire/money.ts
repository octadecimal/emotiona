import type { Checked, Problem } from "../contract/index.ts";
import type { RecordedEvent, RecordedRound } from "./round.ts";

/**
 * A recorded amount in minor units: the amount times the bet, divided by the wager.
 * Undefined when that leaves a fraction. It is the only way an amount is converted.
 */
export function toMinorUnits(
  recorded: string,
  bet: string,
  wager: string,
): string | undefined {
  const product = BigInt(recorded) * BigInt(bet);
  const divisor = BigInt(wager);
  return product % divisor === 0n ? String(product / divisor) : undefined;
}

/** The events of a round as the model holds them, with every amount in minor units. */
export function eventsInMinorUnits(
  { events, wager }: Pick<RecordedRound, "events" | "wager">,
  bet: string,
): Checked<RecordedEvent[]> {
  const problems: Problem[] = [];
  const convert = (recorded: string, at: string) => {
    const minor = toMinorUnits(recorded, bet, wager);
    if (minor !== undefined) return minor;
    problems.push({
      rule: 23,
      at,
      message: `A bet of ${bet} leaves a fraction of ${recorded}.`,
    });
    return recorded;
  };

  const value = events.map((event, position): RecordedEvent => {
    const at = `events/${position}`;
    const { payload } = event;
    return {
      ...event,
      delta: convert(event.delta, `${at}/delta`),
      runningTotal: convert(event.runningTotal, `${at}/runningTotal`),
      payload:
        payload.kind === "award-applied"
          ? {
              ...payload,
              requested: convert(payload.requested, `${at}/payload/requested`),
            }
          : payload.kind === "win-rules-evaluated"
            ? {
                ...payload,
                candidates: payload.candidates.map((candidate, index) => {
                  const where = `${at}/payload/candidates/${index}`;
                  return {
                    ...candidate,
                    base: convert(candidate.base, `${where}/base`),
                    amount: convert(candidate.amount, `${where}/amount`),
                  };
                }),
              }
            : payload,
    };
  });

  return problems.length === 0 ? { ok: true, value } : { ok: false, problems };
}
