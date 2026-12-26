import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";
import { gameFile } from "./server/index.ts";
import { copies, file, ports, repository, served } from "./server/settings.ts";

// Only the mode "edit" opens the game's own file, so a plain `vite` is the safe one.
// Each has a port of its own, with a setting of its own, because a port that was once
// shared must never reach "edit".
export default defineConfig(({ mode }) => {
  const edits = mode === "edit";
  const listensOn = ports()[edits || mode === "try-save" ? mode : "dev"];
  return {
    // Relative, so that the page also works behind another address.
    base: "./",
    resolve: {
      conditions: ["@slotbench/source", ...defaultClientConditions],
    },
    // The two can run at the same time, and a start may clear this folder.
    cacheDir: `node_modules/.vite/${mode}`,
    plugins: [
      react(),
      gameFile({
        repository,
        file,
        copies: edits ? undefined : copies,
        listensOn,
      }),
    ],
    // The game's images and sounds, by the paths in its asset manifest.
    publicDir: "../../../libs/mechanaria/games/pocket-lines/assets",
    server: {
      host: "127.0.0.1",
      port: listensOn.port,
      strictPort: true,
      fs: { allow: served },
    },
  };
});
