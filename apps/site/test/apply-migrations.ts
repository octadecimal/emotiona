import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

function isMigration(value: unknown): value is D1Migration {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "queries" in value &&
    Array.isArray(value.queries) &&
    value.queries.every((query) => typeof query === "string")
  );
}

// vitest.config.ts adds this binding, so the generated types do not know it.
const migrations: unknown = "TEST_MIGRATIONS" in env ? env.TEST_MIGRATIONS : undefined;
if (!Array.isArray(migrations) || !migrations.every(isMigration)) {
  throw new Error("vitest.config.ts did not provide the migrations.");
}

await applyD1Migrations(env.DB, migrations);
