import { describe, expect, it } from "vitest";
import { checkModuleDescriptor } from "./index.ts";

const lists = (count: number) =>
  JSON.parse("[".repeat(count) + "]".repeat(count)) as unknown;
const descriptor = (more: object) => ({
  name: "mechanaria-probe-frontend",
  version: "0.1.0",
  title: "Probe",
  about: "A sample.",
  ...more,
});
const grid = (start: unknown) =>
  descriptor({ fields: { "shown.grid": { type: "data", start } } });

describe("a value that is nested very deeply", () => {
  it.each([
    ["in a property that nobody knows", descriptor({ extra: lists(4000) })],
    ["in data", grid(lists(4000))],
    ["deeper still", grid(lists(100_000))],
  ])("is one problem %s", (_, json) => {
    const checked = checkModuleDescriptor(json);
    expect(checked.ok ? [] : checked.problems).toEqual([
      expect.objectContaining({
        rule: "schema",
        message: "This is nested too deeply.",
      }),
    ]);
  });

  it("is fine up to the limit", () => {
    // The start of a field is three levels down.
    expect(checkModuleDescriptor(grid(lists(197))).ok).toBe(true);
    expect(checkModuleDescriptor(grid(lists(198))).ok).toBe(false);
  });
});
