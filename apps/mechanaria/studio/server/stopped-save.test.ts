import { fork } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { expect, it, onTestFinished } from "vitest";
import { openGameFile } from "./game-file.ts";
import { ask, makeRepository, sampleText } from "./studio.test-support.ts";

/** So large that writing it takes several steps, and a stop can fall between them. */
async function largeGame() {
  const game = JSON.parse(await sampleText()) as Record<string, unknown>;
  const words = Array.from({ length: 30_000 }, (_, index) => [
    `word-${index}`,
    "A long text that makes the file large. ".repeat(2),
  ]);
  return { ...game, text: { en: Object.fromEntries(words) as unknown } };
}

/** What a save that nobody stops writes. */
async function savedText(game: object, before: string) {
  const { repository, file } = await makeRepository(before);
  const opened = await openGameFile(repository, file);
  const { version } = await opened.read();
  await opened.save({ ...game, title: "Changed" }, version);
  return readFile(file, "utf8");
}

/** Starts a server, stops it once a save has begun to write, and gives what is left. */
async function stopDuringSave(game: object, before: string) {
  const { repository, file } = await makeRepository(before);
  const server = fork(
    join(import.meta.dirname, "stopped-server.test-support.ts"),
    [repository, file],
  );
  onTestFinished(() => void server.kill("SIGKILL"));
  const [port] = (await once(server, "message")) as [number];
  const { version } = JSON.parse((await ask(port)).body) as { version: string };

  const files = () => readdir(dirname(file));
  // Changes as soon as anything is written, wherever that is.
  const seen = async () => {
    const { size, mtimeMs } = await stat(file);
    return JSON.stringify([await files(), size, mtimeMs]);
  };
  const start = await seen();
  const save = ask(port, {
    method: "PUT",
    body: JSON.stringify({ document: { ...game, title: "Changed" }, version }),
  }).catch((error: unknown) => error);
  while ((await seen()) === start) await setImmediate();
  const exit = once(server, "exit");
  server.kill("SIGKILL");
  await exit;
  await save;

  return {
    text: await readFile(file, "utf8"),
    // The file that was to replace the game is still there.
    stoppedInTime: (await files()).length > 1,
  };
}

it(
  "leaves the old or the new file when it is stopped during a save",
  { timeout: 120_000 },
  async () => {
    const game = await largeGame();
    const before = `${JSON.stringify(game, null, 2)}\n`;
    const after = await savedText(game, before);
    // The stop can come too late on a busy machine, so it has a few tries.
    let stoppedInTime = false;
    for (let run = 0; run < 8 && !stoppedInTime; run += 1) {
      const left = await stopDuringSave(game, before);
      expect(left.text === before || left.text === after).toBe(true);
      stoppedInTime = left.stoppedInTime;
    }
    expect(stoppedInTime).toBe(true);
  },
);
