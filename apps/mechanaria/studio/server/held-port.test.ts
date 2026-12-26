import { once } from "node:events";
import { connect } from "node:net";
import { expect, it, onTestFinished, vi } from "vitest";
import type * as Copy from "./fresh-copy.ts";
import { freshCopy } from "./fresh-copy.ts";
import { ask, makeRepository, startServer } from "./studio.test-support.ts";

// The mock makes the real copy, and lets a test do something else at that moment.
vi.mock("./fresh-copy.ts", async (original) => ({
  freshCopy: vi.fn((await original<typeof Copy>()).freshCopy),
}));
const real = await vi.importActual<typeof Copy>("./fresh-copy.ts");

/** Starts a server that opens a copy, with work to do while the port is held. */
async function startDuring(work: (port: number) => Promise<unknown>) {
  const place = await makeRepository();
  const free = await startServer({ ...place, copies: undefined });
  await free.server.close();
  vi.mocked(freshCopy).mockImplementationOnce(async (...given) => {
    await work(free.port);
    return real.freshCopy(...given);
  });
  await startServer(place, "127.0.0.1", free.port);
  expect(freshCopy).toHaveBeenCalled();
  return ask(free.port);
}

/** Like an open tab. It never ends a connection itself. */
function client(port: number) {
  const socket = connect(port, "127.0.0.1").on("error", () => undefined);
  onTestFinished(() => void socket.destroy());
  return socket;
}

it("starts although a client connects while the copy is made", async () => {
  const answer = await startDuring((port) => once(client(port), "connect"));
  expect(answer.status).toBe(200);
});

it("starts although a client connects again and again", async () => {
  let open = true;
  onTestFinished(() => void (open = false));
  let connected = 0;
  const again = (port: number, enough: () => void) => {
    if (!open) return;
    client(port)
      .on("connect", () => {
        connected += 1;
        if (connected === 5) enough();
      })
      .on("close", () => setImmediate(again, port, enough));
  };
  const answer = await startDuring(
    (port) => new Promise<void>((enough) => again(port, enough)),
  );
  expect(answer.status).toBe(200);
});
