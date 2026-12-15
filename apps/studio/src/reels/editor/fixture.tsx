import "@fontsource-variable/inter";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { applyReelEdit } from "./reel-edits";
import type { ReelStrips } from "./reel-edits";
import { ReelEditor } from "./reel-editor";
import type { ReelSymbol } from "./reel-editor";

interface History {
  past: ReelStrips[];
  current: ReelStrips;
  future: ReelStrips[];
}

const rows = 2;
const symbols: ReelSymbol[] = [
  { id: "A", label: "A", tone: "mint" },
  { id: "B", label: "B", tone: "rose" },
];
const initial: ReelStrips = [
  ["A", "A", "B", "B"],
  ["A", "A", "B", "B"],
  ["A", "A", "B", "B"],
];

function ReelEditorFixture() {
  const [history, setHistory] = useState<History>({
    past: [],
    current: initial,
    future: [],
  });
  const undo = history.past.at(-1);
  const redo = history.future[0];

  return (
    <ReelEditor
      rows={rows}
      strips={history.current}
      symbols={symbols}
      onEdit={(edit) => {
        setHistory((previous) => {
          const { past, current } = previous;
          const next = applyReelEdit(current, rows, edit);
          return next === current
            ? previous
            : { past: [...past, current], current: next, future: [] };
        });
      }}
      {...(undo && {
        onUndo: () =>
          setHistory({
            past: history.past.slice(0, -1),
            current: undo,
            future: [history.current, ...history.future],
          }),
      })}
      {...(redo && {
        onRedo: () =>
          setHistory({
            past: [...history.past, history.current],
            current: redo,
            future: history.future.slice(1),
          }),
      })}
    />
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<ReelEditorFixture />);
