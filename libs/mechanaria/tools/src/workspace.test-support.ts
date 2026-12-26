import { execFileSync } from "node:child_process";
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
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GraphProject } from "./layout.ts";

const tools = fileURLToPath(new URL("..", import.meta.url));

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
    symlinkSync(target, link, "junction");
  }

  run(script: string, args: readonly string[], cwd = "."): string {
    return execFileSync(process.execPath, [script, ...args], {
      cwd: join(this.root, cwd),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([name]) => !/^NX_/i.test(name)),
        ),
        NX_DAEMON: "false",
      },
    });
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
