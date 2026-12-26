import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { build, createLogger, createServer, resolveConfig } from "vite";
import { expect, it, onTestFinished, vi } from "vitest";
import { file } from "./settings.ts";

const root = join(import.meta.dirname, "..");
const sample = relative(join(root, "../../.."), file);

/** Prepares the studio's own server, without listening, and gives what it prints. */
async function printedBy(mode: string) {
  const customLogger = createLogger("silent");
  const printed: string[] = [];
  customLogger.info = (message) => printed.push(message);
  customLogger.warn = (message) => printed.push(message);
  const server = await createServer({
    root,
    mode,
    customLogger,
    cacheDir: "node_modules/.vite/test",
    optimizeDeps: { noDiscovery: true },
    server: { watch: null },
  });
  onTestFinished(() => server.close());
  return printed.join("\n");
}

it("opens a copy with dev, on its own port", async () => {
  vi.stubEnv("MECHANARIA_STUDIO_PORT", "5291");
  onTestFinished(() => void vi.unstubAllEnvs());
  const printed = await printedBy("development");
  expect(printed).toContain(
    `Opened a fresh copy: ${join("apps/mechanaria/studio/.copy/5291/pocket-lines.json")}`,
  );
  expect(printed).toContain(`Saving does not change ${sample}`);
});

it("opens the file itself with edit, and says not to share it", async () => {
  const printed = await printedBy("edit");
  expect(printed).toContain(`Opened the game's own file: ${sample}`);
  expect(printed).toContain("Do not share this server.");
});

it("keeps the port of edit apart from the one of dev", async () => {
  vi.stubEnv("MECHANARIA_STUDIO_PORT", undefined);
  vi.stubEnv("MECHANARIA_STUDIO_EDIT_PORT", undefined);
  onTestFinished(() => void vi.unstubAllEnvs());
  const serverOf = async (mode: string) =>
    (await resolveConfig({ root, mode }, "serve")).server;

  const common = { host: "127.0.0.1", strictPort: true };
  expect(await serverOf("development")).toMatchObject({
    ...common,
    port: 5283,
  });
  expect(await serverOf("edit")).toMatchObject({ ...common, port: 5284 });
  // A setting made for dev must not bring edit to a port that is shared.
  vi.stubEnv("MECHANARIA_STUDIO_PORT", "5291");
  expect(await serverOf("edit")).toMatchObject({ ...common, port: 5284 });
});

it(
  "shows one changed line when the owner tries a save",
  { timeout: 60_000 },
  async () => {
    const before = await readFile(file);
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(root, "server/try-save.ts")],
      { env: { ...process.env, MECHANARIA_STUDIO_TRY_PORT: "5292" } },
    );
    const lines = stdout
      .split(/\r?\n/)
      .filter((line) => /^[-+](?![-+]{2})/.test(line));
    expect(lines).toEqual([
      '-          "stagger": 140',
      '+          "stagger": 150',
    ]);
    // Git, which comes last, knows nothing of the copy.
    expect(stdout.split("What Git sees")[1]).not.toContain(".copy");
    expect(await readFile(file)).toEqual(before);
  },
);

it("puts none of the server in a build", { timeout: 60_000 }, async () => {
  const built = await build({
    root,
    logLevel: "silent",
    build: {
      write: false,
      rolldownOptions: {
        // The storage is what could bring the server along, once the page uses it.
        input: ["index.html", "src/storage.ts"],
        preserveEntrySignatures: "strict",
      },
    },
  });
  if (!("output" in built)) throw new Error("The build has no single output.");
  const modules = built.output.flatMap((file) =>
    file.type === "chunk" ? file.moduleIds : [],
  );
  const own = modules
    .map((id) => relative(root, id).replaceAll("\\", "/"))
    .filter((id) => !id.startsWith(".."));
  expect(own).toContain("src/storage.ts");
  expect(own).toContain("src/page.tsx");
  expect(own.filter((id) => id.startsWith("server/"))).toEqual([]);
});
