import { Inspector, opensInspector } from "mechanaria-studio-inspector";
import { Modules, Scenes } from "mechanaria-studio-rail";
import { RoundView } from "mechanaria-studio-round";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  { id: "modules", place: "rail", title: "Modules", Component: Modules },
  { id: "scenes", place: "rail", title: "Scenes", Component: Scenes },
  // Centre · Mode map
  // Centre · Board
  {
    id: "inspector",
    place: "inspector",
    title: "Inspector",
    Component: Inspector,
    opens: opensInspector,
  },
  // Inspector · Issues
  // Dock · Round
  { id: "round", place: "dock", title: "Round", Component: RoundView },
  // Dock · Orchestration
  // Dock · Sound bank
];
