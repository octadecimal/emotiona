import { controllersOf } from "mechanaria-studio-editing/controls";
import type { StudioElement } from "mechanaria-studio-editing/scenes";
import type { ElementLink } from "mechanaria-studio-editing/selection";
import type { Studio } from "mechanaria-studio-editing/studio";
import type { IconName } from "mechanaria-studio-parts/icon";
import {
  Note,
  PropertyRow,
  ReferenceButton,
  Section,
} from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { Heading } from "./panel.tsx";

function pathTo(
  elements: readonly StudioElement[],
  id: string,
): readonly StudioElement[] {
  for (const element of elements) {
    if (element.id === id) return [element];
    const children = pathTo(element.children, id);
    if (children.length) return [element, ...children];
  }
  return [];
}

export function elementPath(
  scenes: ReturnType<Studio["scenes"]["read"]>,
  target: ElementLink,
) {
  return pathTo(scenes[target.scene]?.elements ?? [], target.element);
}

const icons: Readonly<Record<string, IconName>> = {
  artwork: "el-artwork",
  text: "el-text",
  group: "el-group",
  reels: "el-reels",
  glow: "el-glow",
  frame: "el-frame",
  prop: "el-prop",
  background: "el-background",
};

export function ElementPanel({
  studio,
  target,
}: {
  readonly studio: Studio;
  readonly target: ElementLink;
}) {
  const { reading } = useReadable(studio.document);
  const path = elementPath(useReadable(studio.scenes), target);
  const { onStage } = useReadable(studio.preview);
  const element = path.at(-1);
  const controllers = controllersOf(reading.top, target);
  return (
    <>
      <Heading
        title={element?.name ?? target.element}
        icon={icons[element?.kind ?? ""] ?? "scene"}
        badge="Scenaria element"
        scene
        subtitle={
          element
            ? `${[target.scene, ...path.map(({ name }) => name)].join(" › ")} · ${element.kind}${onStage.includes(target.scene) ? "" : " · its scene is off stage now"}`
            : target.scene
        }
      />
      <Section title="Controlled by">
        {controllers.map(({ module, reference }) => (
          <PropertyRow
            key={`${module.path}/${reference.name}`}
            label={
              reference.name +
              (reference.from === "game" && reference.name !== "root"
                ? " ↷"
                : "")
            }
          >
            <ReferenceButton
              icon="module"
              onClick={() =>
                studio.selection.open({ kind: "module", path: module.path })
              }
            >
              {module.title}
            </ReferenceButton>
          </PropertyRow>
        ))}
        {!controllers.length && (
          <Note>No module controls this element. It is scenery.</Note>
        )}
      </Section>
    </>
  );
}
