import { spawnSync } from "node:child_process";

export const testPassword = "test";

export type TestAccount = readonly [
  command: "create-root" | "create-member",
  name: string,
];

/** Adds accounts to the store in `dataDir` with the API's own commands. */
export function createTestAccounts(
  binary: string,
  dataDir: string,
  accounts: readonly TestAccount[],
) {
  for (const [command, name] of accounts) {
    const result = spawnSync(binary, [command, name], {
      env: { ...process.env, EMOTIONA_DATA_DIR: dataDir },
      input: `${testPassword}\n`,
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`${command} ${name} exited with ${result.status}`);
    }
  }
}
