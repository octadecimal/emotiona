/**
 * Runs work that ends by opening a game. It settles at once when the member
 * goes elsewhere first, and a later failure is dropped.
 */
export function untilTurnEnds(
  turn: AbortSignal,
  work: (turn: AbortSignal) => Promise<void>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    turn.addEventListener("abort", () => resolve(), { once: true });
    work(turn).then(resolve, reject);
  });
}
