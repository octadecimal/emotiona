// A search budget another part of Studio asks Generate to show. It fills in the
// form and starts nothing.

import { perDraft } from "../model/proposal-preview";
import { maxSeedBudget } from "../runs/client";

/** The rounds asked for, until Generate has taken them. */
export const requestedBudget = perDraft<number | null>(null);

/** What Generate can search of a number of rounds, and whether it is less. */
export const withinLimit = (rounds: number) => ({
  budget: Math.min(rounds, maxSeedBudget),
  cut: rounds > maxSeedBudget,
});
