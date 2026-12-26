import { ModeMapLabel, ModeMapView } from "mechanaria-studio-mode-map";
import type { View } from "./view.ts";

export const views: readonly View[] = [
  // Rail · Modules
  // Rail · Scenes
  // Centre · Mode map
  {
    id: "mode-map",
    place: "centre",
    title: "Mode map",
    Label: ModeMapLabel,
    Component: ModeMapView,
    opens: (target) => target.kind === "mode-map",
  },
  // Centre · Board
  // Inspector · Inspector
  // Inspector · Issues
  // Dock · Round
  // Dock · Orchestration
  // Dock · Sound bank
];
