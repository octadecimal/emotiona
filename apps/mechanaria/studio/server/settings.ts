import { join, resolve } from "node:path";
import process from "node:process";

const app = join(import.meta.dirname, "..");

export const repository = join(app, "../../..");
/** Where the copies go. Git, Nx and Prettier ignore it. */
export const copies = join(app, ".copy");

/** The game that the studio opens. Slice 6 opens the studio's own sample instead. */
export const file = resolve(
  repository,
  process.env["MECHANARIA_STUDIO_FILE"] ||
    "libs/mechanaria/engine/core/schemas/samples/valid/games/pocket-lines.json",
);

/** The port that a setting gives. Without one, or with an empty one, the standard. */
export function portOf(name: string, standard: number): number {
  const text = process.env[name];
  if (!text) return standard;
  const port = /^[0-9]{1,5}$/.test(text) ? Number(text) : 0;
  if (port < 1 || port > 65535) {
    throw new Error(`${name} is "${text}". Give a port from 1 to 65535.`);
  }
  return port;
}

/**
 * All that Vite gives out as files. The page imports from these, so another folder
 * joins the list when the page needs it. The server's own code and the copies do not.
 */
export const served = [
  ...["index.html", "src", "e2e", "sample", "node_modules"].map((path) =>
    join(app, path),
  ),
  join(repository, "node_modules"),
  join(repository, "libs/mechanaria"),
];
