// Changes to the file's own JSON. Everything it does not touch keeps its place.
import {
  sameJson,
  type Json,
  type ReferenceTarget,
} from "mechanaria-engine-core/contract";
import type { Address, Command, Position } from "../commands/index.ts";

type Entries = Readonly<Record<string, Json>>;

/** One entry of a link's settings or references. */
export interface Change {
  readonly list: "settings" | "references";
  readonly at: Address;
  /** Missing to remove the entry. */
  readonly value?: Json;
  /** Where an entry that is not there yet goes. */
  readonly position?: Position;
  /** A list that was empty in the file stays when its last entry goes again. */
  readonly keepList?: boolean;
  /**
   * Asked for by a command, and not to undo one. What holds the same already stays as
   * the file has it, with its order and its note.
   */
  readonly asked?: boolean;
}

export interface Applied {
  readonly document: Json;
  /** What gives the document back as it was. */
  readonly opposite: Change;
}

export function changeOf(command: Command): Change {
  const { at } = command;
  switch (command.command) {
    case "set-setting": {
      const { value, position } = command;
      return {
        list: "settings",
        at,
        asked: true,
        value,
        ...(position && { position }),
      };
    }
    case "set-reference": {
      const { position } = command;
      return {
        list: "references",
        at,
        asked: true,
        value: targetJson(command.target),
        ...(position && { position }),
      };
    }
    case "clear-setting":
      return { list: "settings", at };
    case "clear-reference":
      return { list: "references", at };
  }
}

function targetJson(target: ReferenceTarget): Json {
  const note = target.note === undefined ? {} : { note: target.note };
  return "sound" in target
    ? { sound: target.sound, ...note }
    : { scene: target.scene, element: target.element, ...note };
}

/**
 * The document with the change. `unchanged` when there is nothing to do, and `no-link`
 * when the document has no link at that place.
 */
export function apply(
  document: Json,
  change: Change,
): Applied | "unchanged" | "no-link" {
  return applyUnder(document, change.at.link.split("/"), change);
}

/** Follows the path to the link. Spreading keeps every name where it was. */
function applyUnder(
  value: Json,
  path: readonly string[],
  change: Change,
): Applied | "unchanged" | "no-link" {
  if (!isEntries(value)) return "no-link";
  const [first, ...rest] = path;
  if (first === undefined) {
    if (!Object.hasOwn(value, "library")) return "no-link";
    const edited = editLink(value, change);
    return edited
      ? { document: edited.link, opposite: edited.opposite }
      : "unchanged";
  }
  const inner = entry(value, first);
  if (inner === undefined) return "no-link";
  const applied = applyUnder(inner, rest, change);
  return typeof applied === "string"
    ? applied
    : { ...applied, document: { ...value, [first]: applied.document } };
}

function isEntries(value: Json | undefined): value is Entries {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entry(entries: Entries, name: string): Json | undefined {
  return Object.hasOwn(entries, name) ? entries[name] : undefined;
}

function inserted(
  entries: Entries,
  name: string,
  value: Json,
  before: string | undefined,
): Entries {
  const all = Object.entries(entries);
  const found = all.findIndex(([key]) => key === before);
  all.splice(found < 0 ? all.length : found, 0, [name, value]);
  return Object.fromEntries(all);
}

function without(entries: Entries, name: string): Entries {
  return Object.fromEntries(
    Object.entries(entries).filter(([key]) => key !== name),
  );
}

/** The name that stands after one, to put it back in front of. */
function after(entries: Entries, name: string): string | undefined {
  const names = Object.keys(entries);
  return names[names.indexOf(name) + 1];
}

function holdsAlready(old: Json, value: Json): boolean {
  // A note says why, and a pick of the same target has none to give.
  return (
    sameJson(old, value) ||
    (isEntries(old) && sameJson(without(old, "note"), value))
  );
}

function editLink(
  link: Entries,
  { list, at, value, position = {}, keepList, asked }: Change,
): { link: Entries; opposite: Change } | undefined {
  const { name } = at;
  const current = entry(link, list);
  const entries = isEntries(current) ? current : undefined;
  const old = entries && entry(entries, name);

  if (value === undefined) {
    if (!entries || old === undefined) return undefined;
    const rest = without(entries, name);
    const gone = Object.keys(rest).length === 0 && !keepList;
    const before = after(entries, name);
    const listBefore = gone ? after(link, list) : undefined;
    return {
      link: gone ? without(link, list) : { ...link, [list]: rest },
      opposite: {
        list,
        at,
        value: old,
        position: {
          ...(before !== undefined && { before }),
          ...(listBefore !== undefined && { listBefore }),
        },
      },
    };
  }

  if (old !== undefined) {
    if (asked && holdsAlready(old, value)) return undefined;
    return {
      link: { ...link, [list]: { ...entries, [name]: value } },
      opposite: { list, at, value: old },
    };
  }

  const added = inserted(entries ?? {}, name, value, position.before);
  return {
    link: entries
      ? { ...link, [list]: added }
      : inserted(link, list, added, position.listBefore),
    opposite: {
      list,
      at,
      ...(entries && Object.keys(entries).length === 0 && { keepList: true }),
    },
  };
}
