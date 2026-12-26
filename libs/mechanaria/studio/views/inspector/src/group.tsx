import {
  orchestrationOverrides,
  roots,
} from "mechanaria-studio-editing/controls";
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
import { moneyLabel, Settings } from "./settings.tsx";

function moneyValue(studio: Studio, value: string | number | boolean): string {
  const label = moneyLabel(studio, String(value));
  return label === "minor units" ? `${String(value)} ${label}` : label;
}

export function GroupPanel({
  studio,
  node,
}: {
  readonly studio: Studio;
  readonly node: ModuleNode;
}) {
  const { game, reading } = useReadable(studio.document);
  const { library } = node;
  const changed = [
    ...new Map(
      node.settings.flatMap((row) =>
        row.changed && row.at ? [[row.at.name, row] as const] : [],
      ),
    ).values(),
  ];
  const orchestrations = orchestrationOverrides(game, reading.graph, node);
  const sceneRoots = roots(node);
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
          {!node.inside &&
            (changed.length > 0 ||
              orchestrations.length > 0 ||
              references.length > 0) && (
              <>
                <Subheading>Overrides in this game</Subheading>
                {changed.map(({ name, setting, value, standard }) => (
                  <OverrideRow key={name}>
                    Setting “{setting.title}”:{" "}
                    {setting.type === "money"
                      ? moneyValue(studio, value)
                      : String(value)}
                    {setting.type === "number" && setting.unit
                      ? ` ${setting.unit}`
                      : ""}{" "}
                    (library:{" "}
                    {setting.type === "money"
                      ? moneyValue(studio, standard)
                      : String(standard)}
                    )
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
      {sceneRoots.length > 0 && (
        <Section title="Scene references" aside={<ScenariaChip />}>
          {sceneRoots.map(({ module, reference }) => (
            <PropertyRow key={module.path} label={module.title}>
              <ElementReference studio={studio} row={reference} />
            </PropertyRow>
          ))}
          <Note className="studio-inspector-reference-note">
            One root per module inside. Their parts are found by name.
          </Note>
        </Section>
      )}
      <Section title="Public face">
        <FaceRows face={node.face} />
      </Section>
    </>
  );
}
