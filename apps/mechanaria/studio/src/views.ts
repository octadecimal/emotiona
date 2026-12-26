import { Inspector, opensInspector } from "mechanaria-studio-inspector";
import { Issues, IssuesLabel, opensIssues } from "mechanaria-studio-problems";
import { Modules, Scenes } from "mechanaria-studio-rail";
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
  {
    id: "issues",
    place: "inspector",
    title: "Issues",
    Label: IssuesLabel,
    Component: Issues,
    opens: opensIssues,
  },
  // Dock · Round
  // Dock · Orchestration
  // Dock · Sound bank
];
