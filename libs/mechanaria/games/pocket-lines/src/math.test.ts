import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { entry } from "./archive.test-support.ts";

const math = join(import.meta.dirname, "../math");

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(join(math, path), "utf8"));
}

const archive = readFileSync(join(math, "pocket-lines.tar"));
const rounds: unknown[] = entry(archive, "events.ndjson")
  .trimEnd()
  .split("\n")
  .map((line): unknown => JSON.parse(line));

describe("the committed math package", () => {
  it("has the identities written beside it", () => {
    const manifest: unknown = JSON.parse(entry(archive, "manifest.json"));

    expect(readJson("identity.json")).toEqual({
      archive: "pocket-lines.tar",
      sha256: createHash("sha256").update(archive).digest("hex"),
      mathHash: expect.any(String) as unknown,
    });
    expect(manifest).toHaveProperty(
      "mathHash",
      (readJson("identity.json") as { mathHash: unknown }).mathHash,
    );
  });

  it("records the losing sample round", () => {
    const loss = readJson("rounds/loss.json");

    expect(rounds).toContainEqual(loss);
    expect(loss).toHaveProperty("total", "0");
  });

  it("records the winning sample round, a win on two lines", () => {
    const win = readJson("rounds/win.json");

    expect(rounds).toContainEqual(win);
    const { events } = win as {
      events: {
        payload: {
          kind: string;
          id?: string;
          candidates?: { id: string; lineId: string }[];
        };
      }[];
    };
    const candidates = events.flatMap(
      ({ payload }) => payload.candidates ?? [],
    );
    const paidLines = events
      .filter(({ payload }) => payload.kind === "award-applied")
      .map(
        ({ payload }) => candidates.find(({ id }) => id === payload.id)?.lineId,
      );

    expect(paidLines).toEqual(["top", "middle"]);
  });
});
