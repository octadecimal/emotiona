import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { setTimeout } from "node:timers/promises";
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
  const { document } = await contentOf(path, await readFile(path), file);
  const checked = checkGame(document);
  if (!checked.ok) {
    throw new Error(`${file} is not a game.\n${inWords(checked.problems)}`);
  }

  let last: Promise<unknown> = Promise.resolve();
  /** One after the other. On Windows a file that is being read cannot be replaced. */
  const inTurn = <Result>(work: () => Promise<Result>): Promise<Result> => {
    const done = last.then(work, work);
    last = done;
    return done;
  };
  return {
    path,
    read: () =>
      inTurn(async () => {
        const bytes = await readIfThere(path);
        if (!bytes) throw new Unavailable("The game's file is gone.");
        const { document } = await contentOf(path, bytes);
        return { document, version: hash(bytes) };
      }),
    save: (document, version) => inTurn(() => replace(path, document, version)),
  };
}

/** Why the file cannot be used, in words for the page, so without a path in them. */
export class Unavailable extends Error {}

/**
 * What a file holds. Throws when a save of the same document would write another text,
 * so that a save changes no value that nobody edited. Only at the start is the file named.
 */
async function contentOf(
  path: string,
  bytes: Buffer,
  name = "The game's file",
) {
  let text: string;
  try {
    // A byte order mark stays, and is then no JSON.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Unavailable(`${name} is not valid UTF-8.`);
  }
  const document = jsonOf(text);
  if (document instanceof SyntaxError) {
    throw new Unavailable(`${name} is broken. ${document.message}`);
  }
  const change = firstChange(text, await inTheFormOf(path, text, document));
  if (change) {
    throw new Unavailable(
      `${name} is written in a way that a save would change. ${change} Correct it by hand.`,
    );
  }
  return { text, document };
}

/** Each string, number, word and sign of a JSON text, without the white space between. */
const jsonParts = /"(?:[^"\\]+|\\.)*"|[{}[\],:]|[^\s"{}[\],:]+/g;

/** Where a text first differs from how the studio would write it, but for white space. */
function firstChange(text: string, rewritten: string): string | undefined {
  const parts = rewritten.matchAll(jsonParts);
  for (const { 0: has, index } of text.matchAll(jsonParts)) {
    const next = parts.next();
    const writes = next.done ? "nothing" : next.value[0];
    if (has !== writes) {
      const line = text.slice(0, index).split("\n").length;
      return `Line ${line} has ${has}, and the studio would write ${writes}.`;
    }
  }
  return undefined;
}

const changedOnDisk: Saved = {
  saved: false,
  why: "changed-on-disk",
  message: "The file has changed since the studio read it.",
};

async function replace(
  path: string,
  document: unknown,
  version: string,
): Promise<Saved> {
  const bytes = await readIfThere(path);
  if (!bytes || hash(bytes) !== version) return changedOnDisk;

  const checked = checkGame(document);
  if (!checked.ok) {
    return refused(`This is not a game.\n${inWords(checked.problems)}`);
  }
  const { text: before, document: old } = await contentOf(path, bytes);
  // Text is compared, here and below, so another order of names is a change too. The
  // file keeps the order that a document has, and Git shows it.
  if (backendOf(document) !== backendOf(old)) {
    return refused("The studio does not change the game's backend group.");
  }
  if (JSON.stringify(document) === JSON.stringify(old)) {
    return { saved: true, version };
  }

  const after = Buffer.from(await inTheFormOf(path, before, document));
  // In the same folder, because a file is only replaced in one step on its own disk.
  const folder = dirname(path);
  await expectInPlace(folder);
  const temporary = join(folder, `.${basename(path)}.${randomUUID()}`);
  let saved: Saved;
  try {
    await writeFile(temporary, after, { flag: "wx", flush: true });
    saved = await moveOver(path, temporary, version, hash(after));
  } catch (error) {
    await cleanUp(temporary);
    throw error;
  }
  // After a save it has become the game's file, so there is nothing to clean up.
  if (!saved.saved) await cleanUp(temporary);
  return saved;
}

/** Replaces the file in one step, if it still has the old version. */
async function moveOver(
  path: string,
  temporary: string,
  version: string,
  newVersion: string,
): Promise<Saved> {
  for (const wait of [...waits, undefined]) {
    try {
      // Again, because formatting and writing took a while. No system can replace a
      // file only if it still holds the same. So a change by another program, or a
      // folder that becomes a link, between these lines is not noticed.
      const now = await readIfThere(path);
      if (!now || hash(now) !== version) return changedOnDisk;
      await rename(temporary, path);
      return { saved: true, version: newVersion };
    } catch (error) {
      if (!hasCode(error, "EPERM", "EBUSY", "EACCES")) throw error;
      if (wait !== undefined) await setTimeout(wait);
    }
  }
  return refused("Another program has the game's file in use. Save again.");
}

/** Only tells the terminal when it fails, because why nothing was saved matters more. */
async function cleanUp(temporary: string): Promise<void> {
  try {
    await rm(temporary, { force: true });
  } catch (error) {
    console.error(`Delete ${temporary} by hand.`, error);
  }
}

/** Between the tries to replace a file that another program has open, in milliseconds. */
const waits = [10, 20, 40, 80, 160, 320, 640];

/** The bytes of the file, or undefined when it is gone. */
async function readIfThere(path: string): Promise<Buffer | undefined> {
  try {
    const bytes = await readFile(path);
    // After reading, so that a folder that has become a link is always noticed.
    await expectInPlace(path);
    return bytes;
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

/** The path had no link in it at the start, and must have none now. */
async function expectInPlace(path: string): Promise<void> {
  if ((await realpath(path)) !== path) {
    throw new Unavailable("The game's file has moved. Start the studio again.");
  }
}

export function hasCode(error: unknown, ...codes: readonly string[]): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    codes.some((code) => code === error.code)
  );
}

/** The document as Prettier writes it in this repository, with the file's line endings. */
async function inTheFormOf(
  path: string,
  before: string,
  document: unknown,
): Promise<string> {
  return format(JSON.stringify(document, null, 2), {
    ...(await resolveConfig(path)),
    // Named, because a file could have any ending.
    parser: "json",
    endOfLine: /^[^\n]*\r\n/.test(before) ? "crlf" : "lf",
  });
}

const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const refused = (message: string): Saved => ({
  saved: false,
  why: "refused",
  message,
});

const withBackend = z.looseObject({ backend: z.unknown() });
/** As it is written, so that spelling out a default or another order is a change. */
const backendOf = (game: unknown) =>
  JSON.stringify(withBackend.parse(game).backend);

/** What the text says, or why it is no JSON. */
export function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return error;
    throw error;
  }
}

const inWords = (
  problems: readonly { readonly at: string; readonly message: string }[],
) =>
  problems
    .map(({ at, message }) => `${at || "The document"}: ${message}`)
    .join("\n");
