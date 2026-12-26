import type {
  Json,
  ModelReader,
  ModuleContext,
  ModuleDescriptor,
  ReferenceTarget,
  RunningSystem,
  ValueType,
} from "mechanaria-engine-core/contract";
import type { Scene, SceneElement } from "mechanaria-engine-frontend/scene";

export type Scenes = Readonly<Record<string, Pick<Scene, "elements">>>;

/** The model of the workbench, where a person sets the fields by hand. */
export interface WorkbenchModel extends ModelReader {
  fields(): readonly string[];
  write(field: string, value: Json): void;
}

const starts: Readonly<Record<ValueType, Json>> = {
  boolean: false,
  number: 0,
  text: "",
  money: "0",
  data: [],
  scene: "",
  element: null,
  sound: "",
};

/** Holds every field that a module declares, or shows by a setting. */
export function createModel(
  descriptors: readonly ModuleDescriptor[],
): WorkbenchModel {
  const values = new Map<string, Json>();
  const listeners = new Set<{ fields: readonly string[]; run: () => void }>();
  for (const { fields } of descriptors) {
    for (const [name, { start }] of Object.entries(fields)) {
      values.set(name, start);
    }
  }
  for (const { settings } of descriptors) {
    for (const setting of Object.values(settings)) {
      if (setting.type === "field" && !values.has(setting.default)) {
        values.set(setting.default, starts[setting.of]);
      }
    }
  }
  return {
    fields: () => [...values.keys()],
    read(field) {
      const value = values.get(field);
      if (value === undefined) throw new Error(`There is no field "${field}".`);
      return value;
    },
    subscribe(fields, run) {
      const listener = { fields, run };
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write(field, value) {
      values.set(field, value);
      for (const { fields, run } of [...listeners]) {
        if (fields.includes(field)) run();
      }
    },
  };
}

/** What a module gets when it runs alone, with every setting at its default. */
export function moduleContext(
  { settings, references }: ModuleDescriptor,
  model: ModelReader,
  systems: readonly RunningSystem<unknown>[],
  scenes: Scenes,
): ModuleContext {
  return {
    settings: Object.fromEntries(
      Object.entries(settings).map(([name, setting]) => [
        name,
        setting.default,
      ]),
    ),
    references: fillReferences(references, scenes),
    model,
    word: (key) => key,
    system<System>(contract: { descriptor: { name: string } }) {
      const found = systems.find((one) => one.contract === contract);
      if (found) return found.system as System;
      throw new Error(`The page has no system "${contract.descriptor.name}".`);
    },
  };
}

/** Takes the first element that has every part the module names by default. */
function fillReferences(
  references: ModuleDescriptor["references"],
  scenes: Scenes,
): Record<string, ReferenceTarget> {
  const parts = Object.entries(references).flatMap(([name, reference]) =>
    reference.kind === "element" && reference.part !== undefined
      ? [{ name, part: reference.part }]
      : [],
  );
  if (!references["root"]) return {};
  for (const [scene, { elements }] of Object.entries(scenes)) {
    for (const root of elements.flatMap(withChildren)) {
      const below = root.children.flatMap(withChildren);
      const found = parts.flatMap(({ name, part }) => {
        const element = below.find((one) => one.name === part);
        return element ? [[name, { scene, element: element.id }] as const] : [];
      });
      if (found.length === parts.length) {
        return Object.fromEntries([
          ["root", { scene, element: root.id }],
          ...found,
        ]);
      }
    }
  }
  return {};
}

/** An element and everything in it, front first. */
export function withChildren(element: SceneElement): SceneElement[] {
  return [element, ...element.children.flatMap(withChildren)];
}
