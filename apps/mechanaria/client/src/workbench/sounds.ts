import type {
  Child,
  ReferenceTarget,
  Registry,
} from "mechanaria-engine-core/contract";
import {
  groupOf,
  linkedLibrary,
  type Game,
  type World,
} from "mechanaria-engine-core/document";

/** A template sound is in the bank by the name of its file, as in `line-win`. */
const idOf = (file: string) => file.replace(/^.*\//, "").replace(/\.\w+$/, "");

/** A sound bank with the template sounds of every module, as adding each would make it. */
export function bankOf(registry: Registry): Game["sounds"] {
  return Object.fromEntries(
    registry
      .flatMap((library) =>
        "descriptor" in library
          ? Object.values(library.descriptor.template.sounds)
          : [],
      )
      .map(({ file, ...sound }) => [
        idOf(file),
        { ...sound, placeholder: true },
      ]),
  );
}

/** The template sound for each sound reference of a library, as in `counter.tick`. */
export function defaultSounds(
  child: Child,
  world: World,
  path = "",
): Record<string, ReferenceTarget> {
  const group = groupOf(child, world);
  if (group) {
    return Object.fromEntries(
      Object.entries(group.children).flatMap(([name, inner]) =>
        Object.entries(defaultSounds(inner, world, `${path}${name}.`)),
      ),
    );
  }
  const library = "library" in child ? linkedLibrary(child, world) : undefined;
  if (!library || !("descriptor" in library)) return {};
  return Object.fromEntries(
    Object.entries(library.descriptor.template.sounds).map(
      ([reference, { file }]) => [`${path}${reference}`, { sound: idOf(file) }],
    ),
  );
}
