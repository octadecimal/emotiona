import { IconButton } from "@slotbench/ui/button";
import { Chip } from "@slotbench/ui/chip";
import { SelectField } from "@slotbench/ui/field";
import type {
  ModuleNode,
  ReferenceRow as Row,
} from "mechanaria-studio-editing/document";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Icon } from "mechanaria-studio-parts/icon";
import {
  Note,
  PropertyRow,
  ReferenceButton,
  ReferenceRow,
  SceneDot,
  Section,
} from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useId, useRef, useState } from "react";
import { elementPath } from "mechanaria-studio-editing/controls";
import { countOf } from "./panel.tsx";

export function ScenariaChip() {
  return <Chip className="studio-inspector-scene">into Scenaria</Chip>;
}

const sources = {
  game: "Re-pointed by hand",
  library: "Set by the library",
  name: "Found by its name under the root",
  unset: "Not set",
};

function useElementName(studio: Studio, row: Row) {
  const scenes = useReadable(studio.scenes);
  const target = row.target && "element" in row.target ? row.target : undefined;
  const path = target ? elementPath(scenes, target) : [];
  const name =
    target &&
    [
      target.scene,
      ...(path.length ? path.map(({ name }) => name) : [target.element]),
    ].join(" › ");
  const title = [
    name,
    target && !path.length ? "Not found" : sources[row.from],
    target?.note,
  ]
    .filter(Boolean)
    .join(" · ");
  return { target, path, name, title };
}

export function ElementReference({
  studio,
  row,
}: {
  readonly studio: Studio;
  readonly row: Row;
}) {
  const { target, name, path, title } = useElementName(studio, row);
  return target && path.length ? (
    <ReferenceButton
      source="scene"
      title={title}
      onClick={() => studio.selection.open({ kind: "element", ...target })}
    >
      {name}
    </ReferenceButton>
  ) : (
    <span
      className="ui-reference-button studio-inspector-unset"
      data-missing="true"
      title={title}
    >
      <Icon name="warn" />
      <span>{target ? "Not found" : "Not set"}</span>
    </span>
  );
}

function ElementRow({
  studio,
  row,
  root,
  moduleTitle,
}: {
  readonly studio: Studio;
  readonly row: Row;
  readonly root?: boolean;
  readonly moduleTitle: string;
}) {
  const { target, path, name, title } = useElementName(studio, row);
  const [error, setError] = useState<string>();
  const pickButton = useRef<HTMLButtonElement>(null);
  const { pick } = useReadable(studio.selection);
  const label = root ? "Root" : row.reference.title;
  const pickTitle = root
    ? "Pick another element"
    : "Point this part at another element";
  const resetTitle = root
    ? "Clear root"
    : "Go back to finding it by name under the root";
  const actions = (
    <>
      <IconButton
        ref={pickButton}
        data-inspector-pick={
          pick?.at.link === row.at.link && pick.at.name === row.at.name
            ? ""
            : undefined
        }
        type="button"
        size="small"
        label={`${pickTitle} for ${label}`}
        title={pickTitle}
        onClick={() => {
          setError(undefined);
          studio.selection.startPick({
            at: row.at,
            title: `${moduleTitle} › ${label}`,
          });
        }}
      >
        <Icon name="target" />
      </IconButton>
      {row.from === "game" && (
        <IconButton
          type="button"
          size="small"
          label={root ? resetTitle : `${resetTitle} for ${label}`}
          title={resetTitle}
          onClick={() => {
            const problems = studio.document.run({
              command: "clear-reference",
              at: row.at,
            });
            setError(
              problems.length
                ? problems.map(({ message }) => message).join(" ")
                : undefined,
            );
            if (!problems.length) pickButton.current?.focus();
          }}
        >
          <Icon name={root ? "close" : "reset"} />
        </IconButton>
      )}
    </>
  );
  return (
    <>
      {root ? (
        <PropertyRow label={label} {...(error && { error })}>
          <ElementReference studio={studio} row={row} />
          {actions}
        </PropertyRow>
      ) : (
        <>
          <ReferenceRow
            label={label}
            changed={row.from === "game"}
            title={title}
            actions={
              <>
                {row.from === "game" && <Chip variant="good">re-pointed</Chip>}
                {row.from === "name" && <span>by name</span>}
                {row.from === "library" && <span>library</span>}
                {actions}
              </>
            }
          >
            {path.length ? (
              <>
                <SceneDot />
                <span>{row.from === "name" ? path.at(-1)?.name : name}</span>
              </>
            ) : (
              <Chip variant="attention">not found</Chip>
            )}
          </ReferenceRow>
          {row.from === "game" && target?.note && (
            <Note boxed>{target.note}</Note>
          )}
          {error && <Note role="alert">{error}</Note>}
        </>
      )}
    </>
  );
}

export function SceneReferences({
  studio,
  node,
}: {
  readonly studio: Studio;
  readonly node: ModuleNode;
}) {
  const rows = node.references.filter(
    ({ reference }) => reference.kind === "element",
  );
  const root = rows.find(({ name }) => name === "root");
  const parts = rows.filter((row) => row !== root);
  const named = parts.filter(({ from }) => from === "name").length;
  const changed = parts.filter(({ from }) => from === "game").length;
  const scenes = useReadable(studio.scenes);
  const missing = parts.filter(
    ({ target }) =>
      !target || !("element" in target) || !elementPath(scenes, target).length,
  ).length;
  const library = parts.filter(({ from }) => from === "library").length;
  if (!rows.length) return null;
  const rootRow = root && (
    <ElementRow studio={studio} row={root} moduleTitle={node.title} root />
  );
  return (
    <Section
      title="Scene references"
      aside={<ScenariaChip />}
      {...(parts.length > 0 && {
        fold: "closed",
        beforeFold: {
          content: rootRow,
          foldTitle: countOf(parts.length, "part"),
          foldAside: (
            <span>
              {named} found by name
              {changed > 0 && (
                <>
                  , <strong>{changed} re-pointed</strong>
                </>
              )}
              {library > 0 && `, ${library} from library`}
              {missing > 0 && (
                <>
                  {" "}
                  <Chip variant="attention">
                    <Icon name="warn" />
                    {missing} not found
                  </Chip>
                </>
              )}
            </span>
          ),
        },
        foldedNote: (
          <Note className="studio-inspector-reference-note">
            Each part is the element with that name under the root. Nothing to
            wire.
          </Note>
        ),
      })}
    >
      {parts.length ? (
        <>
          {parts.map((row) => (
            <ElementRow
              key={row.name}
              studio={studio}
              row={row}
              moduleTitle={node.title}
            />
          ))}
        </>
      ) : (
        rootRow
      )}
    </Section>
  );
}

function SoundField({
  studio,
  row,
}: {
  readonly studio: Studio;
  readonly row: Row;
}) {
  const { game } = useReadable(studio.document);
  const id = useId();
  const [error, setError] = useState<string>();
  const field = useRef<HTMLSelectElement>(null);
  const sound = row.target && "sound" in row.target ? row.target.sound : "";
  return (
    <PropertyRow
      label={row.reference.title}
      htmlFor={id}
      changed={row.from === "game"}
      {...(error && { error })}
      onRevert={() => {
        const problems = studio.document.run({
          command: "clear-reference",
          at: row.at,
        });
        setError(
          problems.length
            ? problems.map(({ message }) => message).join(" ")
            : undefined,
        );
        if (!problems.length) field.current?.focus();
      }}
    >
      <SelectField
        id={id}
        ref={field}
        aria-label={row.reference.title}
        value={sound}
        title={[sources[row.from], row.target?.note]
          .filter(Boolean)
          .join(" · ")}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? id + "-error" : undefined}
        onChange={(event) => {
          const choice = event.currentTarget.value;
          const problems = studio.document.run(
            choice
              ? {
                  command: "set-reference",
                  at: row.at,
                  target: { sound: choice },
                }
              : { command: "clear-reference", at: row.at },
          );
          setError(
            problems.length
              ? problems.map(({ message }) => message).join(" ")
              : undefined,
          );
        }}
      >
        {!sound && <option value="">Not set</option>}
        {Object.entries(game.sounds).map(([name, sound]) => (
          <option key={name} value={name}>
            {sound.title}
          </option>
        ))}
        {sound && !Object.hasOwn(game.sounds, sound) && (
          <option value={sound}>{sound}</option>
        )}
      </SelectField>
    </PropertyRow>
  );
}

export function SoundReferences({
  studio,
  node,
}: {
  readonly studio: Studio;
  readonly node: ModuleNode;
}) {
  const sounds = node.references.filter(
    ({ reference }) => reference.kind === "sound",
  );
  return (
    sounds.length > 0 && (
      <Section
        title={countOf(sounds.length, "sound")}
        fold="closed"
        aside="from the sound bank"
      >
        {sounds.map((row) => (
          <SoundField key={row.name} studio={studio} row={row} />
        ))}
      </Section>
    )
  );
}
