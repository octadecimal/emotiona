/**
 * Ends each of these, also when one before it fails. Nothing can be done about such a
 * failure, and what goes on is as good as before, so only a developer hears of it.
 */
export function endAll(ends: readonly (() => void)[]) {
  for (const end of ends) {
    try {
      end();
    } catch (failure) {
      console.error(failure);
    }
  }
}
