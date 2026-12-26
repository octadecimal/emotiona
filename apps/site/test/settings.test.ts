import { expect, it } from "vitest";
import config from "../cloudflare.config.ts";

// The live site depends on every value here. A deploy with another one would make a
// second Worker, leave slotbench.com or use an empty database.
it("keeps the live site's Worker, domain and database", () => {
  expect(config).toMatchObject({
    worker: {
      name: "slotbench",
      domains: ["slotbench.com"],
      env: { DB: { type: "d1", id: "8817125c-5c1d-4049-b7f1-f6934050a73d", name: "slotbench-signups" } },
    },
  });
});

// Applied migrations are never edited. Add new files to this list.
it("keeps the database migrations", () => {
  const files = import.meta.glob<string>("../migrations/*", { eager: true, query: "?raw", import: "default" });
  const migrations = Object.entries(files).map(([path, sql]) => [path, sql.replaceAll("\r\n", "\n")]);
  expect(Object.fromEntries(migrations)).toEqual({
    "../migrations/0001_create_signups.sql": `CREATE TABLE signups (
  email TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL -- UTC, ISO 8601
);
`,
  });
});
