import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const servers = [createServer(), createServer()];
const [studioPort, apiPort] = await Promise.all(
  servers.map(
    (server) =>
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          if (address && typeof address !== "string") resolve(address.port);
          else reject(new Error("Could not allocate an E2E loopback port"));
        });
      }),
  ),
).finally(() =>
  Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(resolve))),
  ),
);

const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
const tests = spawn(process.execPath, [cli, "test", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    EMOTIONA_E2E_STUDIO_PORT: String(studioPort),
    EMOTIONA_E2E_API_PORT: String(apiPort),
  },
});

process.exitCode = await new Promise<number>((resolve, reject) => {
  tests.once("error", reject);
  tests.once("exit", (code) => resolve(code ?? 1));
});
