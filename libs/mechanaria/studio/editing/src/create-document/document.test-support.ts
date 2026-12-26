import type { Json } from "mechanaria-engine-core/contract";
import type { Command } from "../commands/index.ts";
import type {
  ModuleNode,
  ReferenceRow,
  SettingRow,
} from "../document/index.ts";
import { openStandIn, type StandIn } from "../stand-in/index.ts";
import type { Studio } from "../studio/index.ts";

export const meter = "frontend/children/meter";
export const button = "frontend/children/button";

export const setting = (
  link: string,
  name: string,
  value: string | number | boolean,
): Command => ({ command: "set-setting", at: { link, name }, value });

export const unset = (link: string, name: string): Command => ({
  command: "clear-setting",
  at: { link, name },
});

export const point = (
  link: string,
  name: string,
  element: string,
): Command => ({
  command: "set-reference",
  at: { link, name },
  target: { scene: "main", element },
});

export const unpoint = (link: string, name: string): Command => ({
  command: "clear-reference",
  at: { link, name },
});

/** What the file would hold, as text, so that order counts. Saves to find out. */
export async function saved({ studio, storage }: StandIn): Promise<string> {
  await studio.document.save();
  return JSON.stringify(storage.saves.at(-1)?.document);
}

export function open(document?: Json): Promise<StandIn> {
  return openStandIn(document === undefined ? {} : { document });
}

export function nodes(node: ModuleNode): ModuleNode[] {
  return [node, ...node.children.flatMap(nodes)];
}

export function node(studio: Studio, title: string): ModuleNode {
  const found = nodes(studio.document.read().reading.top).find(
    (one) => one.title === title,
  );
  if (!found) throw new Error(`There is no "${title}".`);
  return found;
}

export function row(
  studio: Studio,
  title: string,
  name: string,
): SettingRow | undefined {
  return node(studio, title).settings.find((one) => one.name === name);
}

export function reference(
  studio: Studio,
  title: string,
  name: string,
): ReferenceRow | undefined {
  return node(studio, title).references.find((one) => one.name === name);
}
