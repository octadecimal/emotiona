import { Modules, Scenes } from "mechanaria-studio-rail";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  { id: "modules", place: "rail", title: "Modules", Component: Modules },
  { id: "scenes", place: "rail", title: "Scenes", Component: Scenes },
  // Centre · Mode map
  // Centre · Board
  // Inspector · Inspector
  // Inspector · Issues
  // Dock · Round
  // Dock · Orchestration
  // Dock · Sound bank
];
