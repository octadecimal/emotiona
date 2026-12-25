import { expect, test } from "@playwright/test";
import type { Request, Response } from "@playwright/test";
import { validGameId } from "../src/games/ids";
import { encodeEditor, revisionDefinition } from "../src/games/revision-client";
import { orchardLines } from "../src/model/lines-starter";

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
  return undefined;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function capture(request: Request) {
  let envelope: Record<string, unknown> | undefined;
  try {
    envelope = record(request.postDataJSON() as unknown);
  } catch {
    // Invalid JSON will fail the envelope assertion alongside its method and path.
  }
  const url = new URL(request.url());
  return {
    path: url.pathname + url.search,
    method: request.method(),
    bodyPresent: request.postData() !== null,
    version: envelope?.version,
    operation: record(envelope?.operation),
    validEnvelope:
      !!envelope &&
      exactKeys(envelope, ["version", "context", "operation"]) &&
      typeof envelope.context === "string" &&
      /^[A-Za-z0-9_-]{43}$/u.test(envelope.context),
  };
}

function isOwnedList(operation: Record<string, unknown> | undefined) {
  return (
    !!operation &&
    exactKeys(operation, ["type", "scope"]) &&
    operation.type === "list" &&
    operation.scope === "owned"
  );
}

function isIntegerAtLeast(value: unknown, minimum: number) {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= minimum
  );
}

function expectOwnedSummaries(operation: Record<string, unknown> | undefined) {
  expect(operation).toBeDefined();
  if (!operation) throw new Error("Missing saved-game operation");
  expect(
    exactKeys(operation, ["type", "scope", "games"]),
    "Summary fields",
  ).toBe(true);
  expect(operation.type).toBe("studioSummaries");
  expect(operation.scope).toBe("owned");
  const games = operation.games;
  if (!Array.isArray(games)) throw new Error("Missing summary references");
  expect(games.length).toBeGreaterThan(0);
  expect(games.length).toBeLessThanOrEqual(20);
  const ids = new Set<string>();
  for (const game of games as unknown[]) {
    const ref = record(game);
    if (!ref || !validGameId(ref.gameId))
      throw new Error("Invalid summary game reference");
    expect(exactKeys(ref, ["gameId", "contentRevision", "savedAt"])).toBe(true);
    expect(isIntegerAtLeast(ref.contentRevision, 1)).toBe(true);
    expect(isIntegerAtLeast(ref.savedAt, 0)).toBe(true);
    expect(ids.has(ref.gameId), "Duplicate summary reference").toBe(false);
    ids.add(ref.gameId);
  }
}

export const sessionDraftTest = test.extend<{
  checkSavedGameReads: () => Promise<void>;
}>({
  checkSavedGameReads: async ({ page, baseURL }, use, testInfo) => {
    if (!baseURL) throw new Error("Expected the Studio test server");
    const bootstrap = await page.request.get("/api/games");
    expect(bootstrap.ok()).toBe(true);
    const { context } = (await bootstrap.json()) as { context: string };
    const send = (operation: object) =>
      page.request.post("/api/games", {
        headers: { Origin: new URL(baseURL).origin },
        data: { version: 1, context, operation },
      });
    const created = await send({
      type: "create",
      title: "Session draft history fixture",
      visibility: "private",
      operationId: crypto.randomUUID(),
    });
    expect(created.ok()).toBe(true);
    const { gameId } = (await created.json()) as { gameId: string };
    const requests: ReturnType<typeof capture>[] = [];
    const collect = (request: Request) => {
      if (new URL(request.url()).pathname.startsWith("/api/games"))
        requests.push(capture(request));
    };
    let successfulList = false;
    const recordList = (response: Response) => {
      if (response.ok() && new URL(response.url()).pathname === "/api/games") {
        const request = capture(response.request());
        if (request.method === "POST" && isOwnedList(request.operation))
          successfulList = true;
      }
    };
    try {
      const saved = await send({
        type: "saveVersionedDraft",
        operationId: crypto.randomUUID(),
        gameId,
        expectedDraftVersion: 0,
        definition: await revisionDefinition(orchardLines),
        editor: encodeEditor(orchardLines),
      });
      expect(saved.ok()).toBe(true);
      page.on("request", collect);
      page.on("response", recordList);
      await use(async () => {
        await expect.poll(() => successfulList).toBe(true);
        await expect
          .poll(() =>
            requests.some(({ operation }) => {
              const games = operation?.games;
              return (
                operation?.type === "studioSummaries" &&
                Array.isArray(games) &&
                (games as unknown[]).some(
                  (ref) => record(ref)?.gameId === gameId,
                )
              );
            }),
          )
          .toBe(true);
        for (const request of requests) {
          expect(request.path).toBe("/api/games");
          if (request.method === "GET") {
            expect(request.bodyPresent).toBe(false);
            continue;
          }
          expect(request.method).toBe("POST");
          expect(request.version).toBe(1);
          expect(request.validEnvelope).toBe(true);
          if (!isOwnedList(request.operation))
            expectOwnedSummaries(request.operation);
        }
      });
    } finally {
      page.off("request", collect);
      page.off("response", recordList);
      await testInfo.attach("Saved-game requests", {
        body: JSON.stringify(requests, null, 2),
        contentType: "application/json",
      });
      const archived = await send({
        type: "setArchived",
        operationId: crypto.randomUUID(),
        gameId,
        archived: true,
      });
      expect(archived.ok()).toBe(true);
      const deleted = await send({
        type: "deleteGame",
        operationId: crypto.randomUUID(),
        gameId,
      });
      expect(deleted.ok()).toBe(true);
    }
  },
});
