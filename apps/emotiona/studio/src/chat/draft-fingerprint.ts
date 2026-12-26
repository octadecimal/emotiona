// A short value that changes when the game does, so a proposal can tell that it
// was made for an earlier game.

import type { LinesDraft } from "../model/lines-draft";

/** Settings Studio keeps for itself, which change nothing a person sees. */
const internal = new Set([
  "autoFreeSpinsWinRules",
  "autoHoldSpinWinRules",
  "autoGridEffectsWinRules",
]);

/** Lists whose order shows nowhere, each with what orders its entries. */
const unordered: Readonly<Record<string, readonly string[]>> = {
  awards: ["symbolId", "count"],
  // A paytable's rules. Win rules share the name, and their order does count.
  rules: ["symbolId", "count"],
  reelConstraints: ["reel"],
  reelWeights: ["reel"],
  lockedStops: ["reel", "stop"],
};

/**
 * Whether an empty value here means something. A mode that has a section of its
 * own, even an empty one, does not inherit the base's.
 */
function ownSection([root, , section, inner]: readonly string[]) {
  return (
    root === "modeOverrides" &&
    section !== undefined &&
    (inner === undefined || (section === "paytable" && inner === "paytable"))
  );
}

function sorted(key: string, list: readonly unknown[]) {
  const fields = unordered[key];
  if (
    !fields ||
    !list.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        fields.every((field) => field in entry),
    )
  )
    return list;
  const place = (entry: unknown) =>
    JSON.stringify(
      fields.map((field) => (entry as Record<string, unknown>)[field]),
    );
  return [...list].sort((left, right) =>
    place(left).localeCompare(place(right)),
  );
}

/** One text for one draft, whatever order its keys were written in. */
function canonical(
  value: unknown,
  path: readonly string[],
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "bigint") return `"${value.toString()}"`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const empty = (text: string) => (ownSection(path) ? text : undefined);
  if (Array.isArray(value))
    return value.length === 0
      ? empty("[]")
      : `[${sorted(path.at(-1) ?? "", value)
          .map((item) => canonical(item, [...path, ""]) ?? "null")
          .join(",")}]`;
  const record = value as Record<string, unknown>;
  const fields = Object.keys(record)
    .filter((name) => !internal.has(name))
    .sort()
    .flatMap((name) => {
      const text = canonical(record[name], [...path, name]);
      return text === undefined ? [] : [`${JSON.stringify(name)}:${text}`];
    });
  return fields.length === 0 ? empty("{}") : `{${fields.join(",")}}`;
}

/** FNV-1a from two starting points, for 64 bits. */
function hash(text: string) {
  return [0x811c9dc5, 0x2166136b]
    .map((start) => {
      let value = start;
      for (let index = 0; index < text.length; index++)
        value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
      return (value >>> 0).toString(16).padStart(8, "0");
    })
    .join("");
}

export function draftFingerprint(draft: LinesDraft): string {
  return hash(canonical(draft, []) ?? "");
}
