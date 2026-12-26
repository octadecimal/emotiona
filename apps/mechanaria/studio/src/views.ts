import { Inspector, opensInspector } from "mechanaria-studio-inspector";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  // Rail · Modules
  // Rail · Scenes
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
  // Dock · Orchestration
  // Dock · Sound bank
];
