import { writeFile } from "node:fs/promises";
import { relative } from "node:path";
import type { Reporter, Suite, TestCase } from "@playwright/test/reporter";

function statusOf(test: TestCase) {
  const status = test.results.at(-1)?.status;
  if (status === "passed" && test.expectedStatus === "passed") return "passed";
  if (status === "skipped" && test.expectedStatus === "skipped")
    return "skipped";
  return status === undefined ? "not run" : `unexpected ${status}`;
}

export default class Manifest implements Reporter {
  private tests: TestCase[] = [];

  constructor(private readonly options: { path: string; list: boolean }) {}

  onBegin(_config: unknown, suite: Suite) {
    this.tests = suite.allTests();
  }

  async onEnd() {
    const entries = this.tests.map((test) => {
      const project = test.parent.project();
      if (!project) throw new Error(`No project for browser test ${test.id}`);
      return {
        project: project.name,
        id: test.id,
        file: relative(project.testDir, test.location.file).replaceAll(
          "\\",
          "/",
        ),
        title: test.titlePath().slice(3).join(" > "),
        status: this.options.list ? "listed" : statusOf(test),
        skipReason: test.annotations.find(({ type }) => type === "skip")
          ?.description,
      };
    });
    await writeFile(this.options.path, JSON.stringify(entries));
  }
}
