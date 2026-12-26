import { Board, BoardLabel, opensBoard } from "mechanaria-studio-group-face";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  // Rail · Modules
  // Rail · Scenes
  // Centre · Mode map
  {
    id: "board",
    place: "centre",
    title: "Board",
    Label: BoardLabel,
    Component: Board,
    opens: opensBoard,
  },
  // Inspector · Inspector
  // Inspector · Issues
  // Dock · Round
  // Dock · Orchestration
  // Dock · Sound bank
];
