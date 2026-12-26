// A server in a process of its own, for the test that stops it in the middle of a save.
import process from "node:process";
import { createServer } from "vite";
import { gameFile } from "./index.ts";

const [repository = "", file = ""] = process.argv.slice(2);
const server = await createServer({
  configFile: false,
  root: repository,
  logLevel: "silent",
  optimizeDeps: { noDiscovery: true },
  plugins: [
    gameFile({ repository, file, listensOn: { setting: "NONE", port: 0 } }),
  ],
  server: { host: "127.0.0.1", port: 0, strictPort: true, watch: null },
});
await server.listen();
const address = server.httpServer?.address();
if (!address || typeof address === "string") throw new Error("No port.");
process.send?.(address.port);
