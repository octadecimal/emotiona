// Saves one changed setting into the studio's copy of the game, as the page does, and
// prints what changed. The game's own file stays as it is.
import { spawnSync } from "node:child_process";
import { basename, join, relative } from "node:path";
import process from "node:process";
import { createServer } from "vite";
import { z } from "zod";
import { gameFileAddress } from "../src/storage.ts";
import { copies, file, repository } from "./settings.ts";

type Entries = Record<string, unknown>;
const isEntries = (value: unknown): value is Entries =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const openedSchema = z.object({
  document: z.custom<Entries>(isEntries),
  version: z.string(),
});

/** Adds 10 to the first setting with a number, and gives its name. */
function changeSetting(game: Entries): string {
  const { frontend } = game;
  const children = isEntries(frontend) ? frontend["children"] : undefined;
  for (const [child, link] of Object.entries(children ?? {})) {
    const settings: unknown = isEntries(link) ? link["settings"] : undefined;
    if (!isEntries(settings)) continue;
    for (const [name, value] of Object.entries(settings)) {
      if (typeof value !== "number") continue;
      settings[name] = value + 10;
      return `${child}.${name} from ${value} to ${value + 10}`;
    }
  }
  throw new Error("This game sets no number that could be changed.");
}

function git(...parts: string[]): string {
  const ran = spawnSync("git", parts, { cwd: repository, encoding: "utf8" });
  if (ran.error) throw ran.error;
  // It ends with 1 when it found a difference.
  if (ran.status !== 0 && ran.status !== 1) throw new Error(ran.stderr);
  return ran.stdout;
}

// A port of its own, and so a copy of its own, beside a studio that is running.
const port = process.env["MECHANARIA_STUDIO_TRY_PORT"] ?? "5285";
const server = await createServer({
  root: join(import.meta.dirname, ".."),
  mode: "development",
  cacheDir: "node_modules/.vite/try-save",
  optimizeDeps: { noDiscovery: true },
  server: { port: Number(port) },
});
try {
  await server.listen();
  const origin = `http://127.0.0.1:${port}`;
  const address = new URL(gameFileAddress, origin);
  const { document, version } = openedSchema.parse(
    await (await fetch(address)).json(),
  );
  const changed = changeSetting(document);
  const saved = await fetch(address, {
    method: "PUT",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ document, version }),
  });
  if (!saved.ok) throw new Error(await saved.text());

  const shown = (path: string) =>
    relative(repository, path).replaceAll("\\", "/");
  const copy = join(copies, port, basename(file));
  console.log(`\nSaved ${changed}. The copy now differs from the file:\n`);
  console.log(
    git("diff", "--no-index", "--", shown(file), shown(copy)).trimEnd(),
  );
  console.log(
    "\nWhat Git sees in the whole repository (git status --short):\n",
  );
  console.log(git("status", "--short").trimEnd() || "No changes.");
} finally {
  await server.close();
}
