import { join, resolve } from "node:path";
import process from "node:process";

const app = join(import.meta.dirname, "..");

export const repository = join(app, "../../..");
/** Where the copies go. Git, Nx and Prettier ignore it. */
export const copies = join(app, ".copy");

/** The game that the studio opens. Slice 6 opens the studio's own sample instead. */
export const file = resolve(
  repository,
  process.env["MECHANARIA_STUDIO_FILE"] ??
    "libs/mechanaria/engine/core/schemas/samples/valid/games/pocket-lines.json",
);
