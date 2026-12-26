import { checkModuleDescriptor } from "./check-descriptor.ts";
import type { ModuleDescriptor } from "./descriptor.ts";
import { libraryGroupSchema, type LibraryGroup } from "./group.ts";
import { check, mustPass } from "./problem.ts";
import type { CreateModule, ModuleContext, Running } from "./running.ts";

/** What a module library exports. */
export interface ModuleLibrary {
  readonly descriptor: ModuleDescriptor;
  create(context: ModuleContext): Running;
}

/** What a group library exports. */
export interface GroupLibrary {
  readonly group: LibraryGroup;
}

export type Library = ModuleLibrary | GroupLibrary;

/** The module and group libraries of one side. Each app has one file that lists them. */
export type Registry = readonly Library[];

/** Joins a module's descriptor.json to its code. */
export function defineModule(
  descriptor: unknown,
  create: CreateModule,
): ModuleLibrary {
  const checked = mustPass("The descriptor", checkModuleDescriptor(descriptor));
  return {
    descriptor: checked,
    create: (context) => create(context, checked),
  };
}

/** Reads a group library's group.json. */
export function defineGroup(group: unknown): GroupLibrary {
  return { group: mustPass("The group", check(libraryGroupSchema, group)) };
}

/** A library's name and version, wherever it keeps them. */
export function published(library: Library): ModuleDescriptor | LibraryGroup {
  return "descriptor" in library ? library.descriptor : library.group;
}
