import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const selectedRefs = readFileSync(
  new URL("../assets/selected-slices.txt", import.meta.url),
  "utf8",
).trim().split(/\r?\n/);

const labels = {
  Merged: "✅",
  Building: "🚧",
  Next: "▶️",
  Waiting: "⏳",
  Proposed: "📝",
  Superseded: "↪️",
  "Not kept": "✖️",
};

function dependencyRef(plan, dependency, anchors) {
  const local = /^Slice (\S+)$/.exec(dependency);
  if (local) return `${plan.slice(0, -3)}/${local[1]}`;
  const link = /\[[^\]]*\]\(([^#)]*)#([^)]*)\)/.exec(dependency);
  if (link) return anchors.get(`${link[1].replace(/^\.\//, "") || plan}#${link[2]}`);
  return /^[a-z0-9][a-z0-9-]*\/\S+$/.test(dependency) ? dependency : null;
}

function markdownCell(value) {
  return String(value).replace(/\r?\n/g, " ").replace(/[&<>\\|`*_~\[\]]/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function renderTable(rows, refs = selectedRefs, evidence = {}) {
  if (!Array.isArray(rows)) throw new Error("Expected a plans status JSON array.");
  const byRef = new Map(rows.map((row) => [row.ref, row]));
  const anchors = new Map(rows.map((row) => [`${row.plan}#${row.anchor}`, row.ref]));
  if (byRef.size !== rows.length) throw new Error("Duplicate refs in plans status.");
  if (new Set(refs).size !== refs.length) throw new Error("Duplicate refs in the selection list.");
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    throw new Error("Expected an evidence object keyed by slice ref.");
  }
  for (const [ref, status] of Object.entries(evidence)) {
    if (!byRef.has(ref) || !["merged", "building"].includes(status)) {
      throw new Error(`Invalid evidence for ${ref}. Use a known ref and merged or building.`);
    }
  }

  const indexes = new Map(refs.map((ref, i) => [ref, i + 1]));
  const graph = new Map();
  const visiting = new Set();
  function visit(ref) {
    if (graph.has(ref)) return graph.get(ref);
    if (visiting.has(ref)) throw new Error(`Dependency cycle at ${ref}.`);
    const row = byRef.get(ref);
    if (!row) throw new Error(`Missing selected slice ${ref} in plans status. Check the source revision.`);
    visiting.add(ref);
    const dependencies = row.dependsOn.map(({ text }) => {
      const target = dependencyRef(row.plan, text, anchors);
      if (target !== null && !byRef.has(target)) throw new Error(`Unknown prerequisite "${text}" for ${ref}.`);
      return { target, text };
    });
    const waves = dependencies.map(({ target }) => target === null ? 0 : visit(target).wave);
    const wave = 1 + Math.max(0, ...waves);
    visiting.delete(ref);
    const entry = { row, dependencies, wave };
    graph.set(ref, entry);
    return entry;
  }

  const merged = (ref) => byRef.get(ref).state === "merged" || evidence[ref] === "merged";
  const counts = Object.fromEntries(Object.keys(labels).map((label) => [label, 0]));
  const lines = [
    "| Index | Plan name | Slice ID | Slice title | Status | Wave | Depends on |",
    "| ---: | --- | --- | --- | --- | ---: | --- |",
  ];
  for (const [index, ref] of refs.entries()) {
    const { row, dependencies, wave } = visit(ref);
    let status;
    if (merged(ref)) status = "Merged";
    else if (row.state === "superseded") status = "Superseded";
    else if (row.state === "not kept") status = "Not kept";
    else if (row.gates || dependencies.some(({ target }) => target === null || !merged(target))) status = "Waiting";
    else if (evidence[ref] === "building") status = "Building";
    else if (["in progress", "authorized"].includes(row.state)) status = "Next";
    else if (row.state === "proposed") status = "Proposed";
    else throw new Error(`Unknown state "${row.state}" for ${ref}.`);
    counts[status]++;

    const title = row.heading.replace(/^(?:Slice \S+|\S+\.)\s+/, "");
    const badge = `${labels[status]} ${status}`.replaceAll(" ", "\u00a0");
    const prerequisites = dependencies.map(({ target, text }) => indexes.get(target) ?? target ?? text).join(", ");
    const plan = row.plan.slice(0, -3).replace(/^studio-/, "").replaceAll("-", " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());
    const cells = [index + 1, plan, row.id, title, badge, wave, prerequisites || "—"];
    lines.push(`| ${cells.map(markdownCell).join(" | ")} |`);
  }

  const summary = Object.entries(counts)
    .filter(([status, count]) => count || ["Merged", "Building", "Next", "Waiting"].includes(status))
    .map(([status, count]) => `${count} ${status}`).join(", ");
  lines.push(
    "",
    `**${refs.length} selected** · ${summary}.`,
    "",
    "Wave 1 has no slice prerequisites. Each later wave is one above its highest prerequisite wave, including merged slices. Status reflects current readiness. Depends on lists row indexes or external slice references.",
  );
  return lines.join("\n");
}

export function readStatus(cwd) {
  const args = ["run", "--silent", "upshot", "--", "plans", "status", "--json"];
  const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 * 1024 * 1024 };
  const output = process.platform === "win32"
    ? execFileSync("cmd.exe", ["/d", "/c", "npm.cmd", ...args], options)
    : execFileSync("npm", args, options);
  return JSON.parse(output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: { repo: { type: "string" }, evidence: { type: "string" } } });
    const evidence = values.evidence ? JSON.parse(readFileSync(values.evidence, "utf8").replace(/^\uFEFF/, "")) : {};
    console.log(renderTable(readStatus(values.repo), selectedRefs, evidence));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
