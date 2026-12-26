import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { hasCode, isInside } from "./game-file.ts";

/**
 * Copies a file into `copies/<name>`, which it empties first. `path` is where the file
 * really is, with every link followed.
 */
export async function freshCopy(
  repository: string,
  path: string,
  copies: string,
  name: string,
): Promise<string> {
  // Before anything is deleted or made: through a link that would happen elsewhere.
  const root = await realpath(repository);
  const place = join(root, relative(repository, copies));
  if (!isInside(root, place)) {
    throw new Error(`${copies} is outside the repository.`);
  }
  if ((await realPlace(copies)) !== place) {
    throw new Error(`${copies} is reached through a link. Delete the link.`);
  }
  if (isInside(place, path)) {
    throw new Error(`${path} is the studio's own copy. Open another file.`);
  }

  const bytes = await readFile(path);
  const folder = join(place, name);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const copy = join(folder, basename(path));
  await writeFile(copy, bytes, { flag: "wx" });
  return copy;
}

/** Where a path really is, or would be, when some of its folders do not exist yet. */
async function realPlace(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    return join(await realPlace(dirname(path)), basename(path));
  }
}
