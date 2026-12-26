import { RoundView } from "mechanaria-studio-round";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  // Rail · Modules
  // Rail · Scenes
  // Centre · Mode map
  // Centre · Board
  // Inspector · Inspector
  // Inspector · Issues
  // Dock · Round
  { id: "round", place: "dock", title: "Round", Component: RoundView },
  // Dock · Orchestration
  // Dock · Sound bank
];
