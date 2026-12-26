import { jsonSchema } from "mechanaria-engine-core/contract";
import type { Storage } from "mechanaria-studio-editing/storage";
import { z } from "zod";

/** Where the development server answers for the game's file. */
export const gameFileAddress = "/game-file";

const refusedSchema = z.object({
  saved: z.literal(false),
  why: z.enum(["changed-on-disk", "refused"]),
  message: z.string(),
});
const openedSchema = z.union([
  z.object({ document: jsonSchema, version: z.string() }),
  refusedSchema,
]);
const savedSchema = z.union([
  z.object({ saved: z.literal(true), version: z.string() }),
  refusedSchema,
]);

/**
 * The game's file, through the studio's development server. Both functions reject when
 * the server gives no answer, so a save that rejects may still have been written.
 */
export const gameFileStorage: Storage = {
  async open() {
    const opened = openedSchema.parse(await ask({ cache: "no-store" }));
    if ("message" in opened) throw new Error(opened.message);
    return opened;
  },
  async save(document, version) {
    return savedSchema.parse(
      await ask({
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ document, version }),
      }),
    );
  },
};

async function ask(request: RequestInit): Promise<unknown> {
  const response = await fetch(gameFileAddress, request);
  // Any other server answers this address with a page.
  if (response.headers.get("content-type") !== "application/json") {
    throw new Error("The studio's server did not answer.");
  }
  return response.json();
}
