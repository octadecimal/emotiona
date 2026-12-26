import { Button } from "@slotbench/ui/button";
import { chipClassName } from "@slotbench/ui/chip";
import { marksFor } from "mechanaria-studio-editing/marks";
import { elementKey, railLinks } from "mechanaria-studio-editing/rail-links";
import type { StudioElement } from "mechanaria-studio-editing/scenes";
import type { Target } from "mechanaria-studio-editing/selection";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Icon } from "mechanaria-studio-parts/icon";
import type { IconName } from "mechanaria-studio-parts/icon";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useEffect, useLayoutEffect, useRef } from "react";
import { elementId, RailPanel, RailTree, targetId } from "./rail.tsx";
import type { RailNode } from "./rail.tsx";

const icons: ReadonlyMap<string, IconName> = new Map([
  ["artwork", "el-artwork"],
  ["text", "el-text"],
  ["group", "el-group"],
  ["reels", "el-reels"],
  ["glow", "el-glow"],
  ["frame", "el-frame"],
  ["prop", "el-prop"],
  ["background", "el-background"],
]);

export function Scenes({ studio }: { readonly studio: Studio }) {
  const { selection } = studio;
  const { selected, pick } = useReadable(selection);
  const { game, reading } = useReadable(studio.document);
  const panel = useRef<HTMLDivElement>(null);
  const movingFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const { preview } = studio;
    let order = preview.read().onStage;
    return preview.subscribe(() => {
      const next = preview.read().onStage;
      if (
        order.length === next.length &&
        order.every((id, i) => id === next[i])
      )
        return;
      order = next;
      const active = document.activeElement;
      movingFocus.current =
        active instanceof HTMLElement && panel.current?.contains(active)
          ? active
          : null;
    });
  }, [studio]);
  const { onStage, step } = useReadable(studio.preview);
  useLayoutEffect(() => {
    const focused = movingFocus.current;
    movingFocus.current = null;
    if (focused?.isConnected && document.activeElement === document.body) {
      focused.focus({ preventScroll: true });
    }
  });
  const scenes = useReadable(studio.scenes);
  const controllers = railLinks(reading.top);
  const marks = new Map(
    (selected.kind === "module" ? marksFor(selected, reading) : []).map(
      (mark) => [elementKey(mark.element), mark] as const,
    ),
  );
  const reveal =
    selected.kind === "module"
      ? [...marks.values()].map(({ element }) => elementId(element))
      : [targetId(selected)];

  useEffect(() => {
    if (!pick) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(
            "input, textarea, select, dialog, [role=dialog], [role=alertdialog]",
          ))
      )
        return;
      selection.cancelPick();
      event.preventDefault();
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [pick, selection]);

  function elementRow(scene: string, element: StudioElement): RailNode {
    const target: Target = { kind: "element", scene, element: element.id };
    const key = elementKey(target);
    const mark = marks.get(key);
    const links = controllers.get(key);
    return {
      id: elementId(target),
      target,
      label: element.name,
      source: "scene",
      icon: icons.get(element.kind) ?? "el-artwork",
      picking: Boolean(pick),
      ...(mark
        ? {
            linked: mark.look === "chosen" ? "override" : "name",
            ...(mark.label
              ? { tag: mark.label + (mark.look === "chosen" ? " ↷" : "") }
              : { countIcon: "link", countLabel: "Part found by name" }),
          }
        : links && {
            countIcon: "link",
            count: links.length,
            countLabel:
              "Controlled by " +
              links
                .map(({ title, part }) => title + " (" + part + ")")
                .join(", "),
          }),
      children: element.children.map((child) => elementRow(scene, child)),
    };
  }

  const sceneIds = Object.keys(game.scenes);
  const on = onStage.filter((id) => Object.hasOwn(game.scenes, id));
  const off = sceneIds.filter((id) => !on.includes(id));
  const nodes = [...on, ...off].map((scene, index): RailNode => {
    const target: Target = { kind: "scene", scene };
    const sounds = game.scenes[scene]?.plays ?? [];
    return {
      id: targetId(target),
      target,
      icon: "scene",
      source: "scene",
      label: scene,
      emphasized: true,
      ...(sounds.length > 0 && {
        badge: (
          <span
            className="ui-studio-rail-sounds"
            title={
              "Plays while on stage: " +
              sounds
                .map((sound) => game.sounds[sound]?.title ?? sound)
                .join(", ")
            }
          >
            <Icon name="sound" />
            <span
              aria-label={
                sounds.length + (sounds.length === 1 ? " sound" : " sounds")
              }
            >
              {sounds.length}
            </span>
          </span>
        ),
      }),
      dimmed: index >= on.length,
      open: scene === game.stage[0],
      ...(index < on.length && {
        trailing: (
          <span className="ui-tree-kind">
            {index === 0
              ? "front"
              : index === on.length - 1
                ? "back"
                : index + 1}
          </span>
        ),
      }),
      children:
        scenes[scene]?.elements.map((element) => elementRow(scene, element)) ??
        [],
    };
  });
  const revisions = [
    ...new Set(Object.values(game.scenes).map(({ revision }) => revision)),
  ];
  return (
    <RailPanel
      title="Scenes"
      description="How it looks. Read-only here for now."
      badge={
        revisions.length > 0 && (
          <span
            className={chipClassName({ className: "ui-studio-rail-revision" })}
          >
            Scenaria ·{" "}
            {revisions.length === 1
              ? "rev " + revisions[0]
              : revisions.length + " revisions"}
          </span>
        )
      }
    >
      {pick && (
        <div className="ui-studio-rail-pick">
          <Icon name="target" />
          <span role="status">
            Pick the element for <b>{pick.title}</b>.
          </span>
          <Button size="small" onClick={() => selection.cancelPick()}>
            Cancel
          </Button>
        </div>
      )}
      <div ref={panel} className="ui-studio-rail-scroll ui-scroll-thin">
        <div className="ui-studio-rail-section">
          <span className="ui-eyebrow">On stage now</span>
          <span>front to back · step {step + 1}</span>
        </div>
        <RailTree
          label="Scene graph"
          nodes={nodes}
          selected={selected}
          selection={selection}
          reveal={reveal}
          className="ui-studio-rail-scenes"
        />
      </div>
    </RailPanel>
  );
}
