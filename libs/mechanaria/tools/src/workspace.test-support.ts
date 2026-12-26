import { execFile, execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { GraphProject } from "./layout.ts";

const tools = fileURLToPath(new URL("..", import.meta.url));

export interface LintedFile {
  readonly filePath: string;
  readonly messages: readonly {
    readonly ruleId: string | null;
    /** 2 for an error, which fails a run of the lint target. */
    readonly severity: 1 | 2;
    readonly message: string;
  }[];
}

/** A workspace of temporary libraries that use the real tools and the real Nx. */
export class TemporaryWorkspace {
  // Windows can name the folder in its short form, which ESLint and Nx take for another.
  readonly root = realpathSync.native(
    mkdtempSync(join(tmpdir(), "mechanaria-")),
  );

  constructor() {
    this.write("nx.json", '{ "neverConnectToCloud": true }');
    this.write(
      "tsconfig.base.json",
      readFileSync(join(tools, "../../../tsconfig.base.json"), "utf8"),
    );
    this.write("package.json", '{ "name": "temporary", "private": true }');
    this.write(
      "pnpm-workspace.yaml",
      "packages: [apps/*/*, libs/*/*, libs/mechanaria/*/*, libs/mechanaria/*/*/*]\n",
    );
    const modules = join(tools, "node_modules");
    for (const name of readdirSync(modules)) {
      if (name.startsWith(".")) continue;
      if (!name.startsWith("@")) this.link(name, join(modules, name));
      else {
        for (const inner of readdirSync(join(modules, name))) {
          this.link(`${name}/${inner}`, join(modules, name, inner));
        }
      }
    }
    this.copy(tools, "libs/mechanaria/tools", "mechanaria-tools");
  }

  /** Copies a real library, and makes it importable. */
  copy(library: string, folder: string, name: string): void {
    const copy = join(this.root, folder);
    cpSync(library, copy, {
      recursive: true,
      filter: (path) => !path.includes("node_modules", library.length),
    });
    this.link(name, copy);
  }

  write(path: string, content: string): void {
    const file = join(this.root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  read(path: string): string {
    return readFileSync(join(this.root, path), "utf8");
  }

  /** Makes a folder importable by its package name, as an install would. */
  link(name: string, target: string): void {
    const link = join(this.root, "node_modules", name);
    mkdirSync(dirname(link), { recursive: true });
    // In place of a link that was there before. Without `recursive`, this can only take
    // a link away, and never what it points at.
    rmSync(link, { force: true });
    symlinkSync(target, link, "junction");
  }

  run(script: string, args: readonly string[], cwd = "."): string {
    return execFileSync(process.execPath, [script, ...args], {
      ...this.#options(cwd),
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  /**
   * Lints some folders in one ESLint process, as `eslint <files>` in each of them would.
   * Returns every file it linted, with what it found there.
   */
  lint(folders: readonly string[], files: string): LintedFile[] {
    this.write(
      "lint.mjs",
      `import { ESLint } from "eslint";
const [files, ...folders] = process.argv.slice(2);
const linted = [];
for (const folder of folders) {
  const eslint = new ESLint({ cwd: ${JSON.stringify(this.root)} + "/" + folder });
  for (const { filePath, messages } of await eslint.lintFiles(files)) {
    linted.push({ filePath, messages });
  }
}
console.log("linted" + JSON.stringify(linted));
`,
    );
    const output = this.run("lint.mjs", [files, ...folders]);
    return JSON.parse(
      output.slice(output.lastIndexOf("linted[") + 6),
    ) as LintedFile[];
  }

  /**
   * Runs a script in several folders, some at a time. Returns what each folder that
   * failed had to say.
   */
  async failures(
    script: string,
    args: readonly string[],
    folders: readonly string[],
  ): Promise<string[]> {
    const waiting = [...folders];
    const found: string[] = [];
    const work = async () => {
      for (let cwd = waiting.shift(); cwd; cwd = waiting.shift()) {
        try {
          await promisify(execFile)(
            process.execPath,
            [script, ...args],
            this.#options(cwd),
          );
        } catch (error) {
          const { stdout, stderr } = error as {
            stdout: string;
            stderr: string;
          };
          found.push(`${cwd}: ${stdout}${stderr}`);
        }
      }
    };
    // Other work shares the machine, so not one for every processor.
    const atOnce = Math.min(4, availableParallelism());
    await Promise.all(Array.from({ length: atOnce }, work));
    return found;
  }

  #options(cwd: string) {
    return {
      cwd: join(this.root, cwd),
      encoding: "utf8" as const,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([name]) => !/^NX_/i.test(name)),
        ),
        NX_DAEMON: "false",
        // A process for each plugin takes longer than what the plugins do here.
        NX_ISOLATE_PLUGINS: "false",
      },
    };
  }

  /** Has Nx read the workspace, and returns its projects. */
  projects(): GraphProject[] {
    const nx = join(this.root, "node_modules/nx/dist/bin/nx.js");
    this.run(nx, ["graph", "--file=graph.json"]);
    const { graph } = JSON.parse(this.read("graph.json")) as {
      graph: {
        nodes: Record<string, { data: { root: string; tags?: string[] } }>;
      };
    };
    return Object.entries(graph.nodes).map(([name, { data }]) => ({
      name,
      root: data.root,
      tags: data.tags ?? [],
    }));
  }

  remove(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}
