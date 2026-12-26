import { open, type FileHandle } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { RunningSystem } from "mechanaria-engine-core/contract";
import {
  runStorage,
  type Storage,
} from "mechanaria-engine-core/systems/backend/storage";
import { hold } from "./hold.ts";
import { readJournal, type CutShort } from "./read-journal.ts";

export type { CutShort } from "./read-journal.ts";

/** Storage in one file, with one record on each line. */
export interface Journal extends RunningSystem<Storage> {
  /** What a stop had left of its last record. It is no longer in the file. */
  readonly cutShort: CutShort | undefined;
  /** Lets go of the file. A record that is not on the disk by then rejects. */
  close(): Promise<void>;
}

/**
 * Opens a journal, and makes the file when there is none. Its folder must exist. One
 * process at a time may have it open. Rejects when a line is damaged, and then changes
 * nothing.
 *
 * The folder belongs to one server. Nothing else may move, replace or write the file
 * while that server runs, and no check here could make that safe.
 */
export async function openJournal(given: string): Promise<Journal> {
  // Resolved once, so that a change of the working directory leads nowhere else.
  const path = resolve(given);
  const file = await open(path, "a+");
  let letGo = () => Promise.resolve();
  const close = async () => {
    await file.close();
    await letGo();
  };
  try {
    letGo = await hold(path, await file.stat({ bigint: true }));
    const { records, cutShort, needsNewline } = readJournal(
      path,
      await file.readFile(),
    );
    // A new record must start on a line of its own.
    if (cutShort) await cut(path, file, cutShort.from);
    if (needsNewline) await file.appendFile("\n");
    // Also flushes what the last process wrote and had no time to flush.
    await file.sync();
    await syncFolder(dirname(path));

    return {
      ...runStorage(records, async (line) => {
        await file.appendFile(`${line}\n`);
        await file.sync();
      }),
      cutShort,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * Cuts the end off a file that is open to add to, which on Windows may not cut. So it
 * takes a second handle, and only when the path still leads to the same file.
 */
async function cut(path: string, file: FileHandle, from: number) {
  const second = await open(path, "r+");
  try {
    const [one, two] = await Promise.all(
      [file, second].map((handle) => handle.stat({ bigint: true })),
    );
    if (one?.dev !== two?.dev || one?.ino !== two?.ino) {
      throw new Error(`${path} was replaced while it was read.`);
    }
    await second.truncate(from);
  } finally {
    await second.close();
  }
}

/** Keeps a new file's name. Windows keeps it with the file, and opens no folder. */
async function syncFolder(path: string) {
  if (process.platform === "win32") return;
  const folder = await open(path);
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}
