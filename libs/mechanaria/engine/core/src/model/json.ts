import type { Json } from "../contract/index.ts";

type Entries = readonly (readonly [string, Json])[];

/** The items of a list or the entries of an object, or undefined for anything else. */
function inside(value: Json): Entries | undefined {
  return typeof value === "object" && value !== null
    ? Object.entries(value)
    : undefined;
}

/** Whether two values hold the same. The order of an object's names does not count. */
export function sameJson(left: Json, right: Json): boolean {
  if (left === right) return true;
  const ours = inside(left);
  const theirs = inside(right);
  if (!ours || !theirs || ours.length !== theirs.length) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const other = new Map(theirs);
  return ours.every(([name, value]) => {
    const match = other.get(name);
    return match !== undefined && sameJson(value, match);
  });
}

/** A copy that nobody can change, whoever holds the original. */
export function frozenCopy(value: Json): Json {
  const entries = inside(value);
  if (!entries) return value;
  return Object.freeze(
    Array.isArray(value)
      ? entries.map(([, item]) => frozenCopy(item))
      : Object.fromEntries(
          entries.map(([name, item]) => [name, frozenCopy(item)]),
        ),
  );
}
