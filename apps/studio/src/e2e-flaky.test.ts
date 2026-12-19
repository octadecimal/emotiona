import { describe, expect, it } from "vitest";
import { flakyLogLine, flakySummary, flakyTests } from "../e2e/flaky.ts";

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
    expect(flakyLogLine([])).toBe("");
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

  it("includes the flaky count in the summary heading and sanitizes pipes", () => {
    const summary = flakySummary([
      { project: "desktop", file: "a.spec.ts", title: "x | y", attempts: 2 },
      {
        project: "narrow-phone",
        file: "b.spec.ts",
        title: "second\nflaky",
        attempts: 3,
      },
    ]);
    expect(summary).toContain("### Flaky browser tests (2)");
    expect(summary).toContain("| desktop | a.spec.ts: x y | 2 |");
    expect(summary).toContain("| narrow-phone | b.spec.ts: second flaky | 3 |");
  });

  it("formats a single-line warning for CI logs", () => {
    const single = flakyLogLine([
      {
        project: "desktop",
        file: "studio-live-generation.spec.ts",
        title: "runs >4,096 seeds",
        attempts: 2,
      },
    ]);
    expect(single).toBe(
      "FLAKY_TESTS=1: [desktop] studio-live-generation.spec.ts: runs >4,096 seeds (2 attempts)",
    );

    const multiple = flakyLogLine([
      {
        project: "desktop",
        file: "a.spec.ts",
        title: "first\n  flake",
        attempts: 2,
      },
      {
        project: "narrow-phone",
        file: "b.spec.ts",
        title: "second\tflake",
        attempts: 3,
      },
    ]);
    expect(multiple).toBe(
      "FLAKY_TESTS=2: [desktop] a.spec.ts: first flake (2 attempts); [narrow-phone] b.spec.ts: second flake (3 attempts)",
    );
    expect(multiple).not.toContain("\n");
  });
});
