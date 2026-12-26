import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isInside } from "./game-file.ts";

/**
 * Copies a file into a folder of its own, which it empties first. `path` is where the
 * file really is, with every link followed.
 */
export async function freshCopy(
  path: string,
  copies: string,
  name: string,
): Promise<string> {
  await mkdir(copies, { recursive: true });
  // Through a link this would delete and write somewhere else.
  if ((await lstat(copies)).isSymbolicLink()) {
    throw new Error(`${copies} is a link. Delete it and start again.`);
  }
  if (isInside(copies, path)) {
    throw new Error(`${path} is the studio's own copy. Open another file.`);
  }
  const bytes = await readFile(path);
  const folder = join(copies, name);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder);
  const copy = join(folder, basename(path));
  await writeFile(copy, bytes, { flag: "wx" });
  return copy;
}
