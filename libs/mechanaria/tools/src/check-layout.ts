// Fails when a Mechanaria library's folder, name, tags, version or settings disagree.
// Nx runs it as mechanaria-tools:layout, which writes the project graph first.
import { readCachedProjectGraph, workspaceRoot } from "@nx/devkit";
import { layoutProblems } from "./layout.ts";

const projects = Object.values(readCachedProjectGraph().nodes).map(
  ({ name, data }) => ({ name, root: data.root, tags: data.tags ?? [] }),
);
const problems = layoutProblems(workspaceRoot, projects);
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exitCode = 1;
else console.log("Every Mechanaria library follows the layout.");
