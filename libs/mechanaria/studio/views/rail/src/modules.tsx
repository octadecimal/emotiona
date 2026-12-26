import { Chip } from "@slotbench/ui/chip";
import type { ModuleNode } from "mechanaria-studio-editing/document";
import { elementKey, railLinks } from "mechanaria-studio-editing/rail-links";
import type { Target } from "mechanaria-studio-editing/selection";
import type { Studio } from "mechanaria-studio-editing/studio";
import { Icon } from "mechanaria-studio-parts/icon";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { RailPanel, RailTree, targetId } from "./rail.tsx";
import type { RailNode } from "./rail.tsx";

export function Modules({ studio }: { readonly studio: Studio }) {
  const { selection } = studio;
  const { reading } = useReadable(studio.document);
  const { selected } = useReadable(selection);
  const controlling = new Set(
    selected.kind === "element"
      ? railLinks(reading.top)
          .get(elementKey(selected))
          ?.map(({ path }) => path)
      : [],
  );

  function problemAt(...places: readonly string[]) {
    const problems = reading.errors.filter(({ at }) =>
      places.some((place) => at === place || at.startsWith(place + "/")),
    );
    return (
      problems.length > 0 && (
        <span
          className="ui-studio-rail-warning"
          title={problems.map(({ message }) => message).join("\n")}
        >
          <Icon name="warn" />
          <span className="ui-studio-rail-visually-hidden">Has problems</span>
        </span>
      )
    );
  }

  function moduleRow(node: ModuleNode): RailNode {
    const isGame = node.kind === "game";
    const target: Target = isGame
      ? { kind: "game" }
      : { kind: "module", path: node.path };
    const children = node.children.map(moduleRow);
    const map: Target = { kind: "mode-map" };
    if (isGame && selection.canOpen(map)) {
      children.push({
        id: targetId(map),
        target: map,
        activate: "open",
        label: "Orchestrations",
        kind: node.orchestrations.length,
        icon: "orch",
        trailing: problemAt(node.path + "/orchestrations") || undefined,
      });
    }
    if (!isGame) {
      for (const { at, title } of node.orchestrations) {
        const orchestration: Target = { kind: "orchestration", at };
        children.push({
          id: targetId(orchestration),
          target: orchestration,
          activate: "open",
          label: title,
          icon: "orch",
          trailing: problemAt(at) || undefined,
        });
      }
    }
    const linked =
      controlling.has(node.path) || children.some((child) => child.linked);
    const warning = problemAt(
      node.path.replace(/\/$/, ""),
      ...node.references.map(({ at }) => at.link + "/references/" + at.name),
    );
    return {
      id: targetId(target),
      target,
      label: node.title,
      icon: node.kind === "module" ? "module" : "group",
      ...(isGame && { kind: "game", open: true }),
      ...(node.kind === "group" &&
        node.library && {
          badge: (
            <Chip title="Sealed group, linked to a pinned library version">
              v{node.library.version}
            </Chip>
          ),
        }),
      ...(linked && !isGame && { linked: "name" }),
      ...(warning && { trailing: warning }),
      ...(node.kind === "group" &&
        selection.canOpen(target) && {
          action: { label: "Open", run: () => selection.open(target) },
        }),
      children,
    };
  }

  const nodes: RailNode[] = [
    moduleRow(reading.top),
    {
      id: "systems",
      label: "Systems",
      kind: "engine, always present",
      children: reading.systems.map(({ name }) => {
        const target: Target = { kind: "system", name };
        return {
          id: targetId(target),
          target,
          label: name,
          icon: "system",
          monospace: true,
        };
      }),
    },
  ];
  return (
    <RailPanel
      title="Modules"
      description="What the game does. Kept in the game document."
    >
      <div className="ui-studio-rail-scroll ui-scroll-thin">
        <RailTree
          label="Module graph"
          nodes={nodes}
          selected={selected}
          selection={selection}
          reveal={[targetId(selected)]}
        />
      </div>
    </RailPanel>
  );
}
