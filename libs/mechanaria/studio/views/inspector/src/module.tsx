import type { ModuleNode } from "mechanaria-studio-editing/document";
import type { Studio } from "mechanaria-studio-editing/studio";
import { CheckRow, Section } from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { countOf, FaceRows, Heading } from "./panel.tsx";
import { SceneReferences, SoundReferences } from "./references.tsx";
import { Settings } from "./settings.tsx";

function sealedParent(top: ModuleNode, path: string): ModuleNode | undefined {
  if (!path.startsWith(top.path + "/")) return undefined;
  return (
    top.children.map((child) => sealedParent(child, path)).find(Boolean) ??
    (top.kind === "group" && top.library ? top : undefined)
  );
}

export function ModulePanel({
  studio,
  node,
}: {
  readonly studio: Studio;
  readonly node: ModuleNode;
}) {
  const { reading } = useReadable(studio.document);
  const parent = node.inside ? sealedParent(reading.top, node.path) : undefined;
  const { library, face } = node;
  const description = [
    library && `${library.name} · v${library.version} pinned.`,
    node.about,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <Heading
        icon="module"
        title={node.title}
        subtitle={
          parent ? (
            <>
              {description} Inside the sealed group{" "}
              <button
                type="button"
                className="studio-inspector-parent"
                onClick={() =>
                  studio.selection.open({ kind: "module", path: parent.path })
                }
              >
                {parent.title}
              </button>
              .
            </>
          ) : (
            description
          )
        }
        badge="Module"
      />
      <SceneReferences studio={studio} node={node} />
      <SoundReferences studio={studio} node={node} />
      <Settings studio={studio} node={node} title="Settings" />
      <Section title="Look">
        {node.drawnByCode.length ? (
          <CheckRow status="warning" title="Draws in code">
            {node.drawnByCode.map(({ what, until }) => (
              <div key={what}>
                {what} until {until.charAt(0).toLowerCase() + until.slice(1)}
              </div>
            ))}
            Everything else comes from its scene elements.
          </CheckRow>
        ) : (
          <CheckRow status="ok">
            All of it comes from scene elements. This module brings no art,
            colours or fonts.
          </CheckRow>
        )}
      </Section>
      <Section
        title="What it offers"
        fold="closed"
        aside={[
          countOf(Object.keys(face.triggers).length, "trigger"),
          countOf(Object.keys(face.events).length, "event"),
          countOf(Object.keys(face.reads).length, "read"),
        ].join(", ")}
      >
        <FaceRows face={face} />
      </Section>
    </>
  );
}
