import { describe, expect, it } from "vitest";
import { flakySummary, flakyTests } from "../e2e/flaky.ts";

const spec = (title: string, status: string, results: number) => ({
  title,
  file: "studio.spec.ts",
  tests: [
    {
      projectName: "desktop",
      status,
      results: Array.from({ length: results }, () => ({})),
    },
  ],
});

describe("Playwright flaky test summary", () => {
  it("lists only flaky tests, including those in nested suites", () => {
    const report = {
      suites: [
        {
          title: "studio.spec.ts",
          file: "studio.spec.ts",
          specs: [spec("passes", "expected", 1), spec("flakes", "flaky", 2)],
          suites: [
            { title: "inner", specs: [spec("nested flake", "flaky", 2)] },
            { title: "inner", specs: [spec("fails", "unexpected", 2)] },
          ],
        },
      ],
    };
    expect(flakyTests(JSON.stringify(report))).toEqual([
      {
        project: "desktop",
        file: "studio.spec.ts",
        title: "flakes",
        attempts: 2,
      },
      {
        project: "desktop",
        file: "studio.spec.ts",
        title: "nested flake",
        attempts: 2,
      },
    ]);
  });

  it("reports nothing when no test was flaky", () => {
    const report = { suites: [{ specs: [spec("passes", "expected", 1)] }] };
    expect(flakyTests(JSON.stringify(report))).toEqual([]);
    expect(flakySummary([])).toBe("");
  });

  it("rejects a report with an unexpected shape", () => {
    expect(() => flakyTests("[]")).toThrow(/not an object/u);
    expect(() => flakyTests(JSON.stringify({ suites: {} }))).toThrow(
      /not a list/u,
    );
    expect(() =>
      flakyTests(
        JSON.stringify({ suites: [{ specs: [{ title: "x", tests: [] }] }] }),
      ),
    ).toThrow(/file is not a string/u);
    expect(() => flakyTests("not json")).toThrow();
  });

  it("writes a table that pipes in titles cannot break", () => {
    const summary = flakySummary([
      { project: "desktop", file: "a.spec.ts", title: "x | y", attempts: 2 },
    ]);
    expect(summary).toContain("### Flaky browser tests");
    expect(summary).toContain("| desktop | a.spec.ts: x y | 2 |");
  });
});
