import type { Json } from "../contract/index.ts";

/** A copy that nobody can change, whoever holds the original. */
export function frozenCopy(value: Json): Json {
  if (typeof value !== "object" || value === null) return value;
  const entries: [string, Json][] = Object.entries(value);
  return Object.freeze(
    Array.isArray(value)
      ? entries.map(([, item]) => frozenCopy(item))
      : Object.fromEntries(
          entries.map(([name, item]) => [name, frozenCopy(item)]),
        ),
  );
}
