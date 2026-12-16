import assert from "node:assert/strict";
import test from "node:test";
import { readStatus, renderTable, selectedRefs } from "./print-slices-table.mjs";

function slice(ref, dependsOn = [], state = "in progress", title = "Example title") {
  const [plan, id] = ref.split("/");
  return {
    ref,
    plan: `${plan}.md`,
    id,
    heading: `Slice ${id}: ${title}`,
    anchor: `slice-${id}`,
    state,
    dependsOn: dependsOn.map((text) => ({ text, resolved: false })),
  };
}

test("uses live merge evidence for direct readiness and keeps stable indexes", () => {
  const refs = ["studio/1", "studio/2", "studio/3"];
  const rows = [
    slice("studio/3", ["Slice 2"]),
    slice("studio/2", ["Slice 1", "other/1"]),
    slice("other/1", [], "merged"),
    slice("studio/1"),
    slice("unrelated/1"),
  ];
  const before = renderTable(rows, refs, { "studio/1": "building" });
  assert.match(before, /\| 1 \| Studio \| 1 \| Example title \| 🚧\u00a0Building \| 1 \| — \|/);
  assert.match(before, /\| 2 \| Studio \| 2 \| Example title \| ⏳\u00a0Waiting \| 2 \| 1, other\/1 \|/);

  const after = renderTable(rows, refs, { "studio/1": "merged" });
  assert.match(after, /\| 1 \| Studio \| 1 \| Example title \| ✅\u00a0Merged \| 1 \| — \|/);
  assert.match(after, /\| 2 \| Studio \| 2 \| Example title \| ▶️\u00a0Next \| 2 \| 1, other\/1 \|/);
  assert.match(after, /\| 3 \| Studio \| 3 \| Example title \| ⏳\u00a0Waiting \| 3 \| 2 \|/);
  assert.match(after, /3 selected\*\* · 1 Merged, 0 Building, 1 Next, 1 Waiting/);
  assert.doesNotMatch(after, /unrelated/);

  const appended = renderTable(rows, [...refs, "other/1"], { "studio/1": "merged" });
  assert.deepEqual(appended.split("\n").slice(0, 5), after.replace("1, other/1", "1, 4").split("\n").slice(0, 5));
  assert.match(appended, /\| 4 \| Other \| 1 \| Example title \| ✅\u00a0Merged \| 1 \| — \|/);
});

test("uses retained dependencies and headings in a merged summary", () => {
  const summary = {
    ...slice("studio/3", ["[Prerequisite](other.md#slice-2)"], "merged", "Pipe | label"),
    prs: [123],
  };
  const rows = [slice("other/1", [], "merged"), slice("other/2", ["Slice 1"], "merged"), summary];
  assert.match(renderTable(rows, [summary.ref]), /Pipe &#124; label \| ✅\u00a0Merged \| 3 \| other\/2/);
});

test("does not guess about a missing prerequisite, cycle, or invalid evidence", () => {
  assert.throws(() => renderTable([slice("studio/1", ["Slice 2"])], ["studio/1"]), /Unknown prerequisite/);
  assert.throws(() => renderTable([slice("studio/1", ["Slice 1"])], ["studio/1"]), /Dependency cycle/);
  assert.throws(() => renderTable([], ["studio/1"]), /Missing selected slice/);
  assert.throws(() => renderTable([slice("studio/1")], ["studio/1"], { "studio/1": "green" }), /Invalid evidence/);
});

test("keeps gates and free-text prerequisites waiting without adding a slice wave", () => {
  const rows = [slice("studio/1", ["Review the proposal"]), { ...slice("studio/2"), gates: "Sign-off" }];
  const output = renderTable(rows, ["studio/1", "studio/2"]);
  assert.match(output, /⏳\u00a0Waiting \| 1 \| Review the proposal/);
  assert.match(output, /⏳\u00a0Waiting \| 1 \| —/);
});

test("renders all 48 original indexes from the pinned repo command", () => {
  const rows = readStatus();
  const output = renderTable(rows);
  const renderedRows = output.split("\n").slice(2, 50).map((line) => line.split(" | "));
  const [first, last] = [renderedRows.at(0), renderedRows.at(-1)];
  assert.equal(renderedRows.length, 48);
  assert.deepEqual(renderedRows.map((row) => `studio-${row[1].toLowerCase()}/${row[2]}`), selectedRefs.slice(0, 48));
  assert.deepEqual(renderedRows.map((row) => Number(row[0].slice(2))), Array.from({ length: 48 }, (_, i) => i + 1));
  assert.deepEqual(first.slice(0, 4), ["| 1", "Foundation", "1", "First versioned fixture"]);
  assert.deepEqual(last.slice(0, 3), ["| 48", "Shell", "5"]);
  for (const row of renderedRows) assert.match(row[4], /^\S+\u00a0\S+(?:\u00a0\S+)*$/u);
  const summary = rows.find((row) => row.state === "merged" && row.prs.length && !row.dependsOn.length);
  assert.ok(summary, "expected a merged summary in the pinned data");
  assert.match(renderTable(rows, [summary.ref]), /✅\u00a0Merged/);
});
