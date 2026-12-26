import { bindings, defineConfig } from "cf/config";
import { DATABASE_ID, DATABASE_NAME } from "./database.ts";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "slotbench",
    entrypoint,
    compatibilityDate: "2026-12-17",
    domains: ["slotbench.com"],
    assets: {
      // Everything else in site/ is served without running the Worker.
      runWorkerFirst: ["/", "/api/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ id: DATABASE_ID, name: DATABASE_NAME }),
    },
  },
});
