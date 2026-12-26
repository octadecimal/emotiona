import { controllersOf, elementPath } from "mechanaria-studio-editing/controls";
import { useCallback, useSyncExternalStore } from "react";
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
  const { preview } = studio;
  const readOnStage = useCallback(
    () => preview.read().onStage.includes(target.scene),
    [preview, target.scene],
  );
  const subscribe = useCallback(
    (listener: () => void) => preview.subscribe(listener),
    [preview],
  );
  const onStage = useSyncExternalStore(subscribe, readOnStage, readOnStage);
  const element = path.at(-1);
  const controllers = controllersOf(reading.top, target);
  return (
    <>
      <Heading
        title={element?.name ?? target.element}
        icon={
          (element &&
            Object.hasOwn(icons, element.kind) &&
            icons[element.kind]) ||
          "scene"
        }
        badge="Scenaria element"
        scene
        subtitle={
          element
            ? `${[target.scene, ...path.map(({ name }) => name)].join(" › ")} · ${element.kind}${onStage ? "" : " · its scene is off stage now"}`
            : target.scene
        }
      />
      <Section title="Controlled by">
        {controllers.map(({ module, reference }) => {
          const repointed =
            reference.from === "game" && reference.name !== "root";
          const description = `${module.title} · ${module.path}${repointed ? " · re-pointed" : ""}`;
          return (
            <PropertyRow
              key={`${module.path}/${reference.name}`}
              label={reference.name}
              data-repointed={repointed ? "" : undefined}
              title={repointed ? "re-pointed" : undefined}
            >
              <ReferenceButton
                icon="module"
                title={description}
                aria-description={description}
                onClick={() =>
                  studio.selection.open({ kind: "module", path: module.path })
                }
              >
                {module.title}
              </ReferenceButton>
            </PropertyRow>
          );
        })}
        {!controllers.length && (
          <Note>No module controls this element. It is scenery.</Note>
        )}
      </Section>
    </>
  );
}
