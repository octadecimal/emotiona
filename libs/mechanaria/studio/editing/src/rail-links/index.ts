import type { ModuleNode, Reading } from "../document/index.ts";
import type { ElementLink } from "../selection/index.ts";

export function elementKey({ scene, element }: ElementLink): string {
  return JSON.stringify([scene, element]);
}

/** Read effective module references once, without counting the group's aliases again. */
export function railLinks(top: ModuleNode) {
  const links = new Map<
    string,
    { path: string; title: string; part: string }[]
  >();
  function visit(node: ModuleNode) {
    for (const child of node.children) visit(child);
    if (node.kind !== "module") return;
    for (const { name, target } of node.references) {
      if (!target || !("element" in target)) continue;
      const key = elementKey(target);
      const link = { path: node.path, title: node.title, part: name };
      const list = links.get(key);
      if (list) list.push(link);
      else links.set(key, [link]);
    }
  }
  visit(top);
  return links;
}

type RailProblem = Reading["errors"][number] & {
  readonly severity: "error" | "warning";
};

// Drawn-by-code is a lasting fact shown in the inspector and Issues.
const drawnByCode = 54;

export function railProblems({ top, errors, warnings }: Reading) {
  const under = new Map<string, Set<RailProblem>>();
  function add(problems: Reading["errors"], severity: RailProblem["severity"]) {
    for (const problem of problems) {
      const item = { ...problem, severity };
      for (
        let at = problem.at;
        at;
        at = at.slice(0, Math.max(0, at.lastIndexOf("/")))
      ) {
        const found = under.get(at);
        if (found) found.add(item);
        else under.set(at, new Set([item]));
      }
    }
  }
  add(errors, "error");
  add(
    warnings.filter(({ rule }) => rule !== drawnByCode),
    "warning",
  );

  const rows = new Map<string, ReadonlySet<RailProblem>>();
  function visit(node: ModuleNode): ReadonlySet<RailProblem> {
    const path = node.path.replace(/\/$/, "");
    const at =
      node.kind === "group" && !node.library
        ? path.replace(/\/group$/, "")
        : path;
    const found = new Set(under.get(at));
    for (const { at } of node.references) {
      for (const problem of under.get(at.link + "/references/" + at.name) ?? [])
        found.add(problem);
    }
    for (const { at } of node.orchestrations) {
      const problems = under.get(at);
      if (!problems) continue;
      rows.set(at, problems);
      for (const problem of problems) found.add(problem);
    }
    for (const child of node.children) {
      for (const problem of visit(child)) found.add(problem);
    }
    rows.set(node.path, found);
    return found;
  }
  visit(top);
  const orchestrationSummary = top.path + "/orchestrations";
  const summary = under.get(orchestrationSummary);
  if (summary) rows.set(orchestrationSummary, summary);
  return rows;
}
