import process from "node:process";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative, so that the page also works behind another address.
  base: "./",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.MECHANARIA_STUDIO_PORT ?? 5275),
    strictPort: true,
    allowedHosts: [".ts.net"],
  },
});
