import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

const stateDirectory = process.env.SLOTBENCH_STATE;

export default defineConfig({
  // site/ is published as it is: no bundling, no renamed files.
  publicDir: "site",
  plugins: [cloudflare(stateDirectory ? { persistState: { path: stateDirectory } } : {})],
});
