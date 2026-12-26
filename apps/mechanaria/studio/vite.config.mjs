import process from "node:process";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { gameFile } from "./server/index.ts";
import { copies, file, repository } from "./server/settings.ts";

// Only the mode "edit" opens the game's own file, so a plain `vite` is the safe one.
// Each has a port of its own, with a setting of its own, because a port that was once
// shared must never reach "edit".
export default defineConfig(({ mode }) => {
  const edits = mode === "edit";
  return {
    // Relative, so that the page also works behind another address.
    base: "./",
    // The two can run at the same time, and a start may clear this folder.
    cacheDir: `node_modules/.vite/${mode}`,
    plugins: [
      react(),
      gameFile({ repository, file, copies: edits ? undefined : copies }),
    ],
    server: {
      host: "127.0.0.1",
      port: Number(
        edits
          ? (process.env.MECHANARIA_STUDIO_EDIT_PORT ?? 5284)
          : (process.env.MECHANARIA_STUDIO_PORT ?? 5283),
      ),
      strictPort: true,
    },
  };
});
