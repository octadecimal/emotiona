// Reads Playwright's JSON report and lists the tests it marks `flaky`: failed
// at least once, then passed on a retry. Playwright still exits 0 for them, so
// this is the only place they show up as a list. run.ts appends it to the CI
// job summary.

export interface FlakyTest {
  readonly project: string;
  readonly file: string;
  readonly title: string;
  readonly attempts: number;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown, where: string): JsonRecord[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new Error(
      `Playwright JSON report: ${where} is not a list of objects`,
    );
  }
  return value;
}

function text(record: JsonRecord, key: string, where: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`Playwright JSON report: ${where}.${key} is not a string`);
  }
  return value;
}

function collect(suite: JsonRecord, found: FlakyTest[], where: string): void {
  for (const spec of records(suite["specs"], `${where}.specs`)) {
    const file = text(spec, "file", `${where}.specs[]`);
    const title = text(spec, "title", `${where}.specs[]`);
    for (const test of records(spec["tests"], `${where}.specs[].tests`)) {
      const status = text(test, "status", `${where}.specs[].tests[]`);
      if (status !== "flaky") continue;
      found.push({
        project: text(test, "projectName", `${where}.specs[].tests[]`),
        file,
        title,
        attempts: records(test["results"], `${where}.specs[].tests[].results`)
          .length,
      });
    }
  }
  for (const child of records(suite["suites"], `${where}.suites`)) {
    collect(child, found, `${where}.suites[]`);
  }
}

/** Parses Playwright's JSON report text and returns its flaky tests. */
export function flakyTests(reportJson: string): FlakyTest[] {
  const report: unknown = JSON.parse(reportJson);
  if (!isRecord(report)) {
    throw new Error("Playwright JSON report is not an object");
  }
  const found: FlakyTest[] = [];
  for (const suite of records(report["suites"], "suites")) {
    collect(suite, found, "suites[]");
  }
  return found;
}

function clean(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

/** Markdown for the job summary, or "" when nothing was flaky. */
export function flakySummary(tests: readonly FlakyTest[]): string {
  if (tests.length === 0) return "";
  const cell = (value: string) => value.replace(/[|\s]+/gu, " ").trim();
  const lines = [
    `### Flaky browser tests (${tests.length})`,
    "",
    "These failed, then passed on a retry, so the job stayed green. Each one still needs a fix.",
    "",
    "| Project | Test | Attempts |",
    "| --- | --- | --- |",
    ...tests.map(
      (test) =>
        `| ${cell(test.project)} | ${cell(test.file)}: ${cell(test.title)} | ${test.attempts} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

/** Single-line warning for CI logs, or "" when nothing was flaky. */
export function flakyLogLine(tests: readonly FlakyTest[]): string {
  if (tests.length === 0) return "";
  const items = tests.map(
    (test) =>
      `[${clean(test.project)}] ${clean(test.file)}: ${clean(test.title)} (${test.attempts} attempts)`,
  );
  return `FLAKY_TESTS=${tests.length}: ${items.join("; ")}`;
}
