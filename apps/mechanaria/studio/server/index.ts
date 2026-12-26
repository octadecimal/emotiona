import { once } from "node:events";
import { createServer } from "node:net";
import { realpath } from "node:fs/promises";
import { relative } from "node:path";
import type { Plugin } from "vite";
import { endpoint } from "./endpoint.ts";
import { freshCopy } from "./fresh-copy.ts";
import { openGameFile } from "./game-file.ts";
import type { CommandPort } from "./settings.ts";

export interface GameFileOptions {
  /** The folder that the file must be in, with every link followed. */
  readonly repository: string;
  readonly file: string;
  /** Opens a fresh copy, in a folder in here, instead of the file itself. */
  readonly copies?: string | undefined;
  /** The only port that the server may have. */
  readonly listensOn: CommandPort;
}

/** Lets the studio's page read and save one game file while Vite serves it. */
export function gameFile({
  repository,
  file,
  copies,
  listensOn,
}: GameFileOptions): Plugin {
  return {
    name: "mechanaria-studio:game-file",
    // A build has no server, so it gets none of this.
    apply: "serve",
    // Vite would let every page of this machine read what it serves, also the secret
    // that guards its own socket.
    config: () => ({ server: { cors: false } }),
    async configureServer({ config, middlewares }) {
      middlewares.use("/__open-in-editor", (_request, response) => {
        response.writeHead(404).end();
      });
      if (config.server.host !== "127.0.0.1") {
        throw new Error(
          "The studio writes files. It listens on 127.0.0.1 only.",
        );
      }
      // An option such as --port comes past the check that no two commands share a port.
      // Without strictPort, Vite takes the next one when this one is in use.
      const { port, strictPort } = config.server;
      if (port !== listensOn.port || !strictPort) {
        throw new Error(
          `This command listens on port ${listensOn.port} only, so Vite's own options cannot move it. Set ${listensOn.setting} instead.`,
        );
      }
      const root = await realpath(repository);
      const shown = (path: string) => relative(root, path);
      const original = await openGameFile(repository, file);
      let game = original;
      if (copies === undefined) {
        config.logger.warn(
          `Opened the game's own file: ${shown(game.path)}\nSaving changes it. Do not share this server. Share the one that "dev" starts.`,
        );
      } else {
        // Servers with different ports can run side by side, each with its own copy.
        game = await withPort(port, async () => {
          const name = String(port);
          const copy = await freshCopy(repository, original.path, copies, name);
          return openGameFile(root, copy);
        });
        config.logger.info(
          `Opened a fresh copy: ${shown(game.path)}\nSaving does not change ${shown(original.path)}`,
        );
      }
      middlewares.use(
        endpoint(game, (error) =>
          config.logger.error(error.message, { error }),
        ),
      );
    },
  };
}

/**
 * Does the work while nothing else has the port, or rejects. Vite takes the port only
 * later, when the copy of a studio that is running there would be gone.
 */
async function withPort<Result>(
  port: number,
  work: () => Promise<Result>,
): Promise<Result> {
  // An open tab keeps trying to connect. The port is free only once every connection
  // has ended, so each ends at once.
  const holder = createServer((socket) => socket.destroy());
  holder.listen(port, "127.0.0.1");
  await once(holder, "listening");
  try {
    return await work();
  } finally {
    holder.close();
    await once(holder, "close");
  }
}
