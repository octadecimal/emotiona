import { once } from "node:events";
import { createServer } from "node:net";
import { relative } from "node:path";
import type { Plugin } from "vite";
import { endpoint } from "./endpoint.ts";
import { freshCopy } from "./fresh-copy.ts";
import { openGameFile } from "./game-file.ts";

export interface GameFileOptions {
  /** The folder that the file must be in, with every link followed. */
  readonly repository: string;
  readonly file: string;
  /** Opens a fresh copy, in a folder in here, instead of the file itself. */
  readonly copies?: string | undefined;
}

/** Lets the studio's page read and save one game file while Vite serves it. */
export function gameFile({
  repository,
  file,
  copies,
}: GameFileOptions): Plugin {
  return {
    name: "mechanaria-studio:game-file",
    // A build has no server, so it gets none of this.
    apply: "serve",
    async configureServer({ config, middlewares }) {
      if (config.server.host !== "127.0.0.1") {
        throw new Error(
          "The studio writes files. It listens on 127.0.0.1 only.",
        );
      }
      const shown = (path: string) => relative(repository, path);
      const original = await openGameFile(repository, file);
      let game = original;
      if (copies === undefined) {
        config.logger.warn(
          `Opened the game's own file: ${shown(game.path)}\nSaving changes it. Do not share this server. Share the one that "dev" starts.`,
        );
      } else {
        // Servers with different ports can run side by side, each with its own copy.
        const { port } = config.server;
        await expectFree(port);
        const copy = await freshCopy(original.path, copies, String(port));
        game = await openGameFile(repository, copy);
        config.logger.info(
          `Opened a fresh copy: ${shown(copy)}\nSaving does not change ${shown(original.path)}`,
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

/** Vite takes the port only later, when the copy of who has it would be gone. */
async function expectFree(port: number): Promise<void> {
  const probe = createServer().listen(port, "127.0.0.1");
  await once(probe, "listening");
  probe.close();
  await once(probe, "close");
}
