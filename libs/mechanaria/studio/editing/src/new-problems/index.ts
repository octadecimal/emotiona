import type { Problem } from "mechanaria-engine-core/contract";

/**
 * The problems after a change that were not there before it. Two are the same when they
 * have the same rule, place and words, so one that moved or changed is new. Each one
 * before accounts for one after, so a second of the same is new too.
 */
export function newProblems(
  before: readonly Problem[],
  after: readonly Problem[],
): readonly Problem[] {
  const key = ({ rule, at, message }: Problem) =>
    JSON.stringify([rule, at, message]);
  const left = new Map<string, number>();
  for (const problem of before) {
    left.set(key(problem), (left.get(key(problem)) ?? 0) + 1);
  }
  return after.filter((problem) => {
    const count = left.get(key(problem)) ?? 0;
    left.set(key(problem), count - 1);
    return count < 1;
  });
}
