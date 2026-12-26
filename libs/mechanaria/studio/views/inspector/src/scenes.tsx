import { Dot } from "@slotbench/ui/chip";
import type { Studio } from "mechanaria-studio-editing/studio";
import { KeyValueRow, Section } from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { Heading } from "./panel.tsx";
import { countElements } from "./scene.tsx";

export function ScenesPanel({ studio }: { readonly studio: Studio }) {
  const { game } = useReadable(studio.document);
  const all = useReadable(studio.scenes);
  const linked = Object.keys(game.scenes);
  const scenes = linked.flatMap((id) =>
    Object.hasOwn(all, id) && all[id] ? [all[id]] : [],
  );
  const revisions = new Set(scenes.map(({ revision }) => revision));
  const [revision] = revisions;
  return (
    <>
      <Heading
        mark={
          <Dot className="studio-inspector-scenes-dot" aria-hidden="true" />
        }
        title="Scenes"
        badge="Scenaria"
        scene
        subtitle={`${revisions.size === 1 ? `Working on rev ${revision}. ` : ""}The source of truth for how the game looks. A release pins a revision.`}
      />
      <Section title="Linked scenes" className="studio-inspector-untitled">
        <KeyValueRow label="Scenes">{linked.length}</KeyValueRow>
        <KeyValueRow label="Elements">
          {scenes.reduce(
            (sum, { elements }) => sum + countElements(elements),
            0,
          )}
        </KeyValueRow>
      </Section>
    </>
  );
}
