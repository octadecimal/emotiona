import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  createPaylineDraft,
  editPaylines,
  undoPaylines,
} from "./payline-draft";
import type {
  PaylineBounds,
  PaylineHistory,
  PaylineTier,
} from "./payline-draft";
import { PaylineEditor } from "./payline-editor";

const demoBounds: PaylineBounds = {
  maxColumns: 8,
  maxRows: 8,
  maxCells: 40,
  maxLines: 64,
};
const demoTiers: readonly PaylineTier[] = [
  { id: "cherry-5", mode: "lines", minCount: 5 },
  { id: "cherry-3", mode: "lines", minCount: 3 },
  { id: "bell-12", mode: "any-pays", minCount: 12 },
];

function PaylineFixture() {
  const [history, setHistory] = useState<PaylineHistory>(() => ({
    draft: createPaylineDraft({ columns: 5, rows: 3 }, demoBounds, demoTiers),
    past: [],
  }));
  return (
    <PaylineEditor
      draft={history.draft}
      bounds={demoBounds}
      canUndo={history.past.length > 0}
      onAction={(action) =>
        setHistory(
          (current) => editPaylines(current, action, demoBounds).history,
        )
      }
      onUndo={() => setHistory(undoPaylines)}
    />
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<PaylineFixture />);
