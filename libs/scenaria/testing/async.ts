/** Keep synchronous test doubles on the same promise contract as their real implementations. */
export function promiseOf<T>(work: () => T): Promise<T> {
  return new Promise(resolve => resolve(work()));
}
