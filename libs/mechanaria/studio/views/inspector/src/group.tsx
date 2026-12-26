import type { Game } from "mechanaria-studio-editing/core";
import type { ModuleNode } from "mechanaria-studio-editing/document";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Icon } from "mechanaria-studio-parts/icon";
import {
  KeyValueRow,
  Note,
  OverrideRow,
  PropertyRow,
  Section,
  Subheading,
} from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { countOf, FaceRows, Heading } from "./panel.tsx";
import { ElementReference, ScenariaChip } from "./references.tsx";
import { Settings } from "./settings.tsx";

function roots({ children }: ModuleNode) {
  return children.flatMap(function descend(child): {
    module: ModuleNode;
    row: ModuleNode["references"][number];
  }[] {
    if (child.kind !== "module") return child.children.flatMap(descend);
    const row = child.references.find(({ name }) => name === "root");
    return row ? [{ module: child, row }] : [];
  });
}

function orchestrationOverrides(game: Game, path: string) {
  const names = path.split("/").filter((_, index) => index % 3 === 2);
  const last = names.pop() ?? "";
  let group = game.frontend;
  for (const name of names) {
    const child = Object.hasOwn(group.children, name)
      ? group.children[name]
      : undefined;
    if (!child || !("group" in child)) return [];
    group = child.group;
  }
  const link = Object.hasOwn(group.children, last)
    ? group.children[last]
    : undefined;
  return link && "library" in link ? Object.entries(link.orchestrations) : [];
}

export function GroupPanel({
  studio,
  node,
}: {
  readonly studio: Studio;
  readonly node: ModuleNode;
}) {
  const { game } = useReadable(studio.document);
  const { library } = node;
  const changed = node.settings.filter((row) => row.changed);
  const orchestrations = node.inside
    ? []
    : orchestrationOverrides(game, node.path);
  const references = node.references.filter(({ from }) => from === "game");
  const elements = references.filter(
    ({ reference }) => reference.kind === "element",
  ).length;
  const sounds = references.length - elements;
  return (
    <>
      <Heading
        icon="group"
        title={node.title}
        badge={
          library ? (
            <>
              <Icon name="lock" />
              Sealed group
            </>
          ) : (
            "Group"
          )
        }
        subtitle={[node.about, "From outside it looks like one module."]
          .filter(Boolean)
          .join(" ")}
      />
      {library && (
        <Section title="Library link">
          <KeyValueRow label="Pinned version">
            <b>v{library.version}</b>
          </KeyValueRow>
          {(changed.length > 0 ||
            orchestrations.length > 0 ||
            references.length > 0) && (
            <>
              <Subheading>Overrides in this game</Subheading>
              {changed.map(({ name, setting, value, standard }) => (
                <OverrideRow key={name}>
                  Setting “{setting.title}” {String(value)}
                  {setting.type === "number" && setting.unit
                    ? ` ${setting.unit}`
                    : ""}{" "}
                  (library: {String(standard)})
                </OverrideRow>
              ))}
              {orchestrations.map(([name, { title }]) => (
                <OverrideRow key={name}>
                  Orchestration “{title}” replaced in this game
                </OverrideRow>
              ))}
              {elements > 0 && (
                <OverrideRow>
                  {countOf(elements, "scene reference")} set
                </OverrideRow>
              )}
              {sounds > 0 && (
                <OverrideRow>
                  {countOf(sounds, "sound reference")} set
                </OverrideRow>
              )}
            </>
          )}
        </Section>
      )}
      <Settings studio={studio} node={node} title="Settings it exposes" />
      <Section title="Scene references" aside={<ScenariaChip />}>
        {roots(node).map(({ module, row }) => (
          <PropertyRow key={module.path} label={module.title}>
            <ElementReference studio={studio} row={row} />
          </PropertyRow>
        ))}
        <Note className="studio-inspector-reference-note">
          One root per module inside. Their parts are found by name.
        </Note>
      </Section>
      <Section title="Public face">
        <FaceRows face={node.face} />
      </Section>
    </>
  );
}
