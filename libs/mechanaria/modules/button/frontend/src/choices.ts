import { fitsType, type Json } from "mechanaria-engine-core/contract";

/** What a list of money offers around the current choice, which may not be in it. */
export interface Choices {
  readonly previous: string | undefined;
  readonly next: string | undefined;
  /** What to take when the current one is not in the list: never more, if there is less. */
  readonly instead: string | undefined;
}

export function choicesAround(list: Json, current: string): Choices {
  const choices = (Array.isArray(list) ? (list as readonly Json[]) : [])
    .filter((one): one is string => fitsType("money", one))
    .sort((left, right) => (BigInt(left) < BigInt(right) ? -1 : 1));
  const previous = choices.findLast((one) => BigInt(one) < BigInt(current));
  const next = choices.find((one) => BigInt(one) > BigInt(current));
  const instead = choices.includes(current)
    ? undefined
    : (previous ?? choices[0]);
  return { previous, next, instead };
}
