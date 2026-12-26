// A service of its own for the chat's browser tests, with a stand-in for
// OpenRouter. Coming back from another site, a real browser leaves out the
// SameSite=Strict session cookie, so these journeys need two sites, and
// "localhost" and "127.0.0.1" are two: Studio is on the first and the stand-in
// on the second.

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { startStandIn } from "./openrouter-stand-in";
import type { StandIn } from "./openrouter-stand-in";

const API_BIN = process.env.EMOTIONA_E2E_API_BIN ?? "";
const STATIC_DIR = process.env.EMOTIONA_E2E_STATIC_DIR ?? "";

export interface ChatService {
  /** Studio's address. */
  readonly studio: string;
  readonly standIn: StandIn;
  readonly log: () => string;
  readonly stop: () => Promise<void>;
}

/** Starts it with a root account and members, whose password is "test". */
export async function startChatService(
  root: string,
  members: readonly string[] = [],
  settings: (standIn: StandIn) => Record<string, string> = () => ({}),
): Promise<ChatService> {
  const dataDir = mkdtempSync(join(tmpdir(), "emotiona-chat-"));
  const standIn = await startStandIn();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    EMOTIONA_ADDR: "127.0.0.1:0",
    EMOTIONA_DATA_DIR: dataDir,
    EMOTIONA_STATIC_DIR: STATIC_DIR,
    EMOTIONA_KEY_ENCRYPTION_SECRET: randomBytes(32).toString("hex"),
    EMOTIONA_OPENROUTER_ORIGIN: standIn.origin,
    ...settings(standIn),
  };
  // The suite's own server answers from recordings, which would replace these.
  delete env.EMOTIONA_CHAT_SOURCE;
  for (const [command, name] of [
    ["create-root", root],
    ...members.map((member) => ["create-member", member]),
  ] as const) {
    const created = spawnSync(API_BIN, [command, name], {
      env,
      input: "test\n",
      encoding: "utf8",
    });
    expect(created.status, created.stderr).toBe(0);
  }

  let log = "";
  const service = spawn(API_BIN, [], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  service.stderr.on("data", (chunk) => (log += String(chunk)));
  const port = () => /listening on 127\.0\.0\.1:(\d+)/u.exec(log)?.[1];
  await expect.poll(port, { timeout: 30_000 }).toBeDefined();
  return {
    studio: `http://localhost:${port()!}`,
    standIn,
    log: () => log,
    async stop() {
      if (service.exitCode === null) {
        const exited = new Promise((done) => service.once("exit", done));
        service.kill();
        await exited;
      }
      standIn.close();
      // SQLite files can stay locked for a moment after the exit on Windows.
      await rm(dataDir, {
        recursive: true,
        force: true,
        maxRetries: 20,
        retryDelay: 250,
      });
    },
  };
}

export async function signIn(page: Page, user: string) {
  await page.getByLabel("Username").fill(user);
  await page.getByLabel("Password").fill("test");
  await page.getByRole("button", { name: "Sign in" }).click();
}
