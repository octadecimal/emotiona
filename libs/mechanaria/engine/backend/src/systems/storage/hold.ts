import { once } from "node:events";
import type { BigIntStats } from "node:fs";
import { createServer } from "node:net";

/**
 * Keeps every other process on this machine off a file, until this one ends or lets go.
 * It takes a name that the system gives to one process at a time, and takes back however
 * the process ends: a named pipe on Windows, an abstract socket on Linux. A lock file
 * would stay behind after a crash. Another system has no such name, and is refused.
 */
export async function hold(
  path: string,
  // The file itself, whatever path leads to it.
  { dev, ino }: Pick<BigIntStats, "dev" | "ino">,
): Promise<() => Promise<void>> {
  const name = `mechanaria-journal-${dev}-${ino}`;
  const server = createServer((socket) => socket.destroy());
  try {
    server.listen({
      path: process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `\0${name}`,
      exclusive: true,
    });
    await once(server, "listening");
  } catch (cause) {
    throw new Error(
      (cause as NodeJS.ErrnoException).code === "EADDRINUSE"
        ? `Another process has ${path} open. Only one may write to it.`
        : `Could not keep other processes off ${path}.`,
      { cause },
    );
  }
  server.unref();
  return () => new Promise((resolve) => server.close(() => resolve()));
}
