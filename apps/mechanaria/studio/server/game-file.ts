import { createHash, randomUUID } from "node:crypto";
import { open, readFile, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { checkGame } from "mechanaria-engine-core/document";
import type { Saved } from "mechanaria-studio-editing/storage";
import { format, resolveConfig } from "prettier";
import { z } from "zod";

/** The one game file that a server reads and writes. */
export interface GameFile {
  /** Where it really is, with every link followed. */
  readonly path: string;
  /** `version` is a hash of the file's bytes. */
  read(): Promise<{ readonly document: unknown; readonly version: string }>;
  /** Writes the document if the file still has this version. */
  save(document: unknown, version: string): Promise<Saved>;
}

export function isInside(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return (
    way !== "" &&
    way !== ".." &&
    !way.startsWith(`..${sep}`) &&
    !isAbsolute(way)
  );
}

/** Rejects for a file that is outside the repository or is not a game. */
export async function openGameFile(
  repository: string,
  file: string,
): Promise<GameFile> {
  const path = await realpath(file);
  if (!isInside(await realpath(repository), path)) {
    throw new Error(`${file} is outside the repository.`);
  }
  const problems = problemsOf(await readFile(path, "utf8"));
  if (problems) throw new Error(`${file} is not a game.\n${problems}`);

  let last: Promise<unknown> = Promise.resolve();
  return {
    path,
    async read() {
      const bytes = await readFile(path);
      return { document: parse(bytes.toString()), version: hash(bytes) };
    },
    // One after the other, so that nothing comes between the check of the version and
    // the write.
    save(document, version) {
      const save = () => replace(path, document, version);
      const saved = last.then(save, save);
      last = saved;
      return saved;
    },
  };
}

async function replace(
  path: string,
  document: unknown,
  version: string,
): Promise<Saved> {
  const bytes = await readIfThere(path);
  if (!bytes || hash(bytes) !== version) {
    return {
      saved: false,
      why: "changed-on-disk",
      message: "The file has changed since the studio read it.",
    };
  }
  if ((await realpath(path)) !== path) {
    throw new Error("The game's file has moved. Start the studio again.");
  }

  const checked = checkGame(document);
  if (!checked.ok) {
    return refused(`This is not a game.\n${inWords(checked.problems)}`);
  }
  const before = bytes.toString();
  const old = parse(before);
  if (backendOf(document) !== backendOf(old)) {
    return refused("The studio does not change the game's backend group.");
  }
  if (JSON.stringify(document) === JSON.stringify(old)) {
    return { saved: true, version };
  }

  const after = Buffer.from(await inTheFormOf(path, before, document));
  // In the same folder, because a file is only replaced in one step on its own disk.
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}`);
  try {
    const handle = await open(temporary, "wx");
    try {
      await handle.writeFile(after);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return { saved: true, version: hash(after) };
}

async function readIfThere(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** The document as Prettier writes it in this repository, with the file's line endings. */
async function inTheFormOf(
  path: string,
  before: string,
  document: unknown,
): Promise<string> {
  return format(JSON.stringify(document, null, 2), {
    ...(await resolveConfig(path)),
    filepath: path,
    endOfLine: /^[^\n]*\r\n/.test(before) ? "crlf" : "lf",
  });
}

const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const parse = (text: string): unknown => JSON.parse(text);

const refused = (message: string): Saved => ({
  saved: false,
  why: "refused",
  message,
});

const withBackend = z.looseObject({ backend: z.unknown() });
/** As it is written, so that spelling out a default counts as a change. */
const backendOf = (game: unknown) =>
  JSON.stringify(withBackend.parse(game).backend);

/** Why a file's text is not a game, or undefined when it is one. */
function problemsOf(text: string): string | undefined {
  let json: unknown;
  try {
    json = parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return error.message;
    throw error;
  }
  const checked = checkGame(json);
  return checked.ok ? undefined : inWords(checked.problems);
}

const inWords = (
  problems: readonly { readonly at: string; readonly message: string }[],
) =>
  problems
    .map(({ at, message }) => `${at || "The document"}: ${message}`)
    .join("\n");
