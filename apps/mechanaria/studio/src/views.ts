import { Board, BoardLabel, opensBoard } from "mechanaria-studio-group-face";
import { Inspector, opensInspector } from "mechanaria-studio-inspector";
import { Modules, Scenes } from "mechanaria-studio-rail";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  { id: "modules", place: "rail", title: "Modules", Component: Modules },
  { id: "scenes", place: "rail", title: "Scenes", Component: Scenes },
  // Centre · Mode map
  // Centre · Board
  {
    id: "board",
    place: "centre",
    title: "Board",
    Label: BoardLabel,
    Component: Board,
    opens: opensBoard,
  },
  // Inspector · Inspector
  {
    id: "inspector",
    place: "inspector",
    title: "Inspector",
    Component: Inspector,
    opens: opensInspector,
  },
  // Inspector · Issues
  // Dock · Round
  // Dock · Orchestration
  // Dock · Sound bank
];
