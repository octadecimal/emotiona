import { execFileSync } from "node:child_process";
import path from "node:path";
import { DATABASE_ID } from "../database.ts";

const root = path.join(import.meta.dirname, "..");

// Set only by the browser tests, to keep their data away from `nx run site:dev`.
const stateDirectory = process.env.SLOTBENCH_STATE;

/** Runs a `cf d1` command against the local database. `--local` keeps it off Cloudflare. */
export function localD1(command: string[], options: string[] = []): string {
  return execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules/cf/bin/cf"),
      "d1",
      ...command,
      DATABASE_ID,
      ...options,
      "--local",
      ...(stateDirectory ? ["--persist-to", stateDirectory] : []),
    ],
    { cwd: root, encoding: "utf8", env: { ...process.env, CF_SEND_TELEMETRY: "false" } },
  );
}
