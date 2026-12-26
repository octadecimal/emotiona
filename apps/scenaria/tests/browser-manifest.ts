import { writeFile } from 'node:fs/promises';
import { relative } from 'node:path';
import type { Reporter, Suite, TestCase } from '@playwright/test/reporter';

export default class BrowserManifest implements Reporter {
  private tests: TestCase[] = [];
  private readonly options: { manifest: string; list: boolean };

  constructor(options: { manifest: string; list: boolean }) {
    this.options = options;
  }

  onBegin(_config: unknown, suite: Suite) {
    this.tests = suite.allTests();
  }

  async onEnd() {
    const entries = this.tests.map(test => {
      const result = test.results.at(-1);
      return {
        project: 'scenaria',
        id: test.id,
        file: relative(process.cwd(), test.location.file).replaceAll('\\', '/'),
        title: test.titlePath().slice(3).join(' > '),
        status: this.options.list ? 'listed' :
          test.expectedStatus === 'passed' ? result?.status ?? 'not run' : `expected ${test.expectedStatus}`,
      };
    });
    await writeFile(this.options.manifest, JSON.stringify(entries));
  }
}
