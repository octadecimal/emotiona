import { fork } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { expect, it, onTestFinished } from "vitest";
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

it.each([1, 2, 3])(
  "leaves the old or the new file when it is stopped during a save (%i)",
  { timeout: 60_000 },
  async () => {
    const game = await largeGame();
    const before = `${JSON.stringify(game, null, 2)}\n`;
    const { repository, file } = await makeRepository(before);
    const server = fork(
      join(import.meta.dirname, "stopped-server.test-support.ts"),
      [repository, file],
    );
    onTestFinished(() => void server.kill("SIGKILL"));
    const [port] = (await once(server, "message")) as [number];
    const { version } = JSON.parse((await ask(port)).body) as {
      version: string;
    };

    // What the folder looks like. It changes as soon as the save begins to write.
    const seen = async () => [
      ...(await readdir(dirname(file))),
      (await stat(file)).size,
      (await stat(file)).mtimeMs,
    ];
    const start = JSON.stringify(await seen());
    let answered = false;
    const save = ask(port, {
      method: "PUT",
      body: JSON.stringify({
        document: { ...game, title: "Changed" },
        version,
      }),
    }).then(
      () => (answered = true),
      // The server is stopped before it can answer.
      (error: unknown) => expect(error).toBeInstanceOf(Error),
    );
    while (JSON.stringify(await seen()) === start) await setImmediate();
    server.kill("SIGKILL");
    await once(server, "exit");
    await save;

    expect(answered).toBe(false);
    expect([before, before.replace('"Pocket Lines"', '"Changed"')]).toContain(
      await readFile(file, "utf8"),
    );
  },
);
