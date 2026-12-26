import { groupBoard, groupTrail } from "mechanaria-studio-editing/group-face";
import type { Target } from "mechanaria-studio-editing/selection";
import type { Studio } from "mechanaria-studio-editing/studio";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useCallback, useEffect, useRef, useState } from "react";
import { GameForm } from "./game.tsx";
import { GroupForm } from "./group.tsx";

/** The path of the group that a target asks for, or undefined when it names none. */
function groupAsked(target: Target, studio: Studio): string | undefined {
  const { top } = studio.document.read().reading;
  if (target.kind === "game") return top.path;
  if (target.kind !== "module") return undefined;
  return groupTrail(top, target.path).length > 0 ? target.path : undefined;
}

export function opensBoard(target: Target, studio: Studio): boolean {
  return groupAsked(target, studio) !== undefined;
}

/** The group that was opened last. Opening anything else leaves it. */
function useShownPath(studio: Studio): string {
  const asked = useCallback(() => {
    const { opened } = studio.selection.read();
    return (
      (opened && groupAsked(opened, studio)) ??
      studio.document.read().reading.top.path
    );
  }, [studio]);
  const [path, setPath] = useState(asked);
  useEffect(() => {
    let last = studio.selection.read().opened;
    return studio.selection.subscribe(() => {
      const { opened } = studio.selection.read();
      if (opened === last) return;
      last = opened;
      const next = opened && groupAsked(opened, studio);
      if (next !== undefined) setPath(next);
    });
  }, [studio]);
  return path;
}

export function BoardLabel({ studio }: { readonly studio: Studio }) {
  const path = useShownPath(studio);
  const { reading } = useReadable(studio.document);
  const trail = groupTrail(reading.top, path);
  const group = trail.length > 1 ? trail.at(-1) : undefined;
  return <>{group ? `Board · ${group.title}` : "Board"}</>;
}

export function Board({ studio }: { readonly studio: Studio }) {
  const path = useShownPath(studio);
  const { game, reading } = useReadable(studio.document);
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Set while the board itself leads somewhere, so that the focus follows.
  const leading = useRef(false);
  const trail = groupTrail(reading.top, path);
  const board = trail.length > 1 ? groupBoard(game, reading, path) : undefined;

  useEffect(() => {
    // The tab's panel scrolls, and another group starts at its top.
    if (root.current?.parentElement) root.current.parentElement.scrollTop = 0;
    if (leading.current) heading.current?.focus();
    leading.current = false;
  }, [path]);

  const go = (target: Target) => {
    leading.current = studio.selection.read().pick === undefined;
    studio.selection.open(target);
  };

  return (
    <div ref={root} className="ui-group-face">
      {board ? (
        <GroupForm
          studio={studio}
          board={board}
          trail={trail}
          heading={heading}
          go={go}
        />
      ) : (
        <GameForm studio={studio} heading={heading} go={go} />
      )}
    </div>
  );
}
