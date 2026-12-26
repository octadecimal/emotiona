import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { game, picking } from "./server.test-support.ts";
import {
  startServer,
  type RunningServer,
  type ServerOptions,
} from "./start.ts";

// Starting a process takes seconds on a busy machine, and this starts several.
const limit = { timeout: 60_000 };

let folder = "";
let server: RunningServer | undefined;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mechanaria-spin-"));
});
afterEach(async () => {
  await server?.stop();
  rmSync(folder, { recursive: true });
});
const start = async (options: Partial<ServerOptions>) => {
  server = await startServer({
    game,
    math: picking(),
    data: join(folder, "data"),
    port: 0,
    ...options,
  });
  return server;
};

/** Runs the command to its end. */
async function spin(url: string, ...given: string[]) {
  const child = spawn(process.execPath, [
    join(import.meta.dirname, "spin.ts"),
    ...["--url", url, "--keep", join(folder, "player.json"), ...given],
  ]);
  let said = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (text) => (said += String(text)));
  }
  const [code] = (await once(child, "close")) as [number];
  return { code, lines: said.trimEnd().split("\n") };
}

it("spins, and hears of a round that a stop held up", limit, async () => {
  const first = await start({ math: picking("loss") });
  expect(await spin(first.url)).toEqual({
    code: 0,
    lines: [
      "Session started. The balance is 100000.",
      "The round is settled. 100000 - 100 bet + 0 won = 99900, which is right.",
    ],
  });
  await first.stop();

  let paused = () => {};
  const isPaused = new Promise<void>((resolve) => (paused = resolve));
  const second = await start({
    math: picking("win"),
    pauseAfter: "picked",
    log: (line) => {
      if (line.startsWith("Paused")) paused();
    },
  });
  const held = spin(second.url, "--bet", "500");
  await isPaused;
  await second.stop();
  expect(await held).toEqual({
    code: 1,
    lines: [
      "Session resumed. The balance is 99900.",
      "The server cannot answer now.",
      "Run this again once the server is back. No spin is lost.",
    ],
  });
  // Nobody listens there now, and the request is still kept.
  expect((await spin(second.url)).lines[0]).toContain("gave no answer");

  const third = await start({});
  expect(await spin(third.url)).toEqual({
    code: 0,
    lines: [
      "Session resumed. The balance is 100900.",
      "Asking about the spin that had no answer.",
      "The round is settled. 99900 - 500 bet + 1500 won = 100900, which is right.",
    ],
  });
});
