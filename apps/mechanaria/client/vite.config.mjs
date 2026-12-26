import { defineConfig } from "vite";

export default defineConfig({
  // Relative, so that the pages also work behind another address.
  base: "./",
  server: {
    host: "127.0.0.1",
    port: Number(process.env.MECHANARIA_CLIENT_PORT ?? 5273),
    strictPort: true,
  },
});
