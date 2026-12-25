import { readdirSync, readFileSync } from "node:fs";
import {
  checkSystemDescriptor,
  createRunning,
  defineGroup,
  defineModule,
  fieldsSchema,
  mustPass,
} from "../contract/index.ts";
import type { World } from "./face.ts";
import type { GraphSide } from "./game.ts";

export const schemas = new URL("../../schemas/", import.meta.url);

export interface Sample {
  readonly name: string;
  readonly json: unknown;
}

/** The samples in a folder, as in `valid/frontend/modules`. */
export function samplesIn(folder: string): Sample[] {
  const url = new URL(`samples/${folder}/`, schemas);
  return readdirSync(url).map((file) => ({
    name: file.replace(".json", ""),
    json: JSON.parse(readFileSync(new URL(file, url), "utf8")) as unknown,
  }));
}

export const sides = ["frontend", "backend"] as const;

/** What the valid samples of one side publish together. */
export function sampleWorld(side: GraphSide): World {
  const systems = [
    ...samplesIn("valid/shared/systems"),
    ...samplesIn(`valid/${side}/systems`),
  ];
  const modules = samplesIn(`valid/${side}/modules`);
  const groups = samplesIn(`valid/${side}/groups`);
  const fields = samplesIn(`valid/${side}/fields`)[0]?.json;
  return {
    systems: systems.map(({ name, json }) =>
      mustPass(name, checkSystemDescriptor(json)),
    ),
    libraries: [
      ...modules.map(({ json }) =>
        defineModule(json, (_context, descriptor) =>
          createRunning(descriptor, () => ({ triggers: {} })),
        ),
      ),
      ...groups.map(({ json }) => defineGroup(json)),
    ],
    engineFields: fieldsSchema.parse(fields),
  };
}
