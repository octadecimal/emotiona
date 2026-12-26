import { readFile, writeFile } from "node:fs/promises";
import { afterEach, expect, it, vi } from "vitest";
import { gameFileStorage } from "../src/storage.ts";
import {
  makeRepository,
  sampleText,
  startServer,
} from "./studio.test-support.ts";

afterEach(() => vi.unstubAllGlobals());

/** Lets the storage call a real server as a page that the server gave out would. */
async function onItsPage() {
  const place = await makeRepository(await sampleText());
  const { port } = await startServer(place);
  const origin = `http://127.0.0.1:${port}`;
  const send = fetch;
  vi.stubGlobal("fetch", (path: string, request: RequestInit) => {
    const headers = new Headers(request.headers);
    if (request.method === "PUT") headers.set("origin", origin);
    return send(new URL(path, origin), { ...request, headers });
  });
  return `${place.copies}/0/game.json`;
}

const titled = (text: string, title: string) =>
  text.replace('"Pocket Lines"', `"${title}"`);

it("opens the document as it is written, and saves a change to it", async () => {
  const file = await onItsPage();
  const text = await readFile(file, "utf8");
  const { document, version } = await gameFileStorage.open();
  expect(JSON.stringify(document)).toBe(JSON.stringify(JSON.parse(text)));

  const changed = JSON.parse(
    titled(JSON.stringify(document), "Changed"),
  ) as typeof document;
  const saved = await gameFileStorage.save(changed, version);
  expect(saved).toEqual({
    saved: true,
    version: (await gameFileStorage.open()).version,
  });
  expect(await readFile(file, "utf8")).toBe(titled(text, "Changed"));
});

it("says that the file has changed, or why a document is refused", async () => {
  const file = await onItsPage();
  const { document, version } = await gameFileStorage.open();
  expect(await gameFileStorage.save({ title: "No game" }, version)).toEqual({
    saved: false,
    why: "refused",
    message: expect.stringContaining("This is not a game.") as string,
  });
  await writeFile(file, titled(await readFile(file, "utf8"), "Elsewhere"));
  expect(await gameFileStorage.save(document, version)).toEqual({
    saved: false,
    why: "changed-on-disk",
    message: expect.any(String) as string,
  });
});

it("rejects with the reason when the file cannot be read", async () => {
  const file = await onItsPage();
  await writeFile(file, "{");
  await expect(gameFileStorage.open()).rejects.toThrow("JSON");
});

it("rejects when another server answers", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(
      new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      }),
    ),
  );
  await expect(gameFileStorage.open()).rejects.toThrow("did not answer");
});
