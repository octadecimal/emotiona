import { describe, expect, it } from "vitest";
import { validGameId, validGameTitle } from "../targets/service";

const gameId = "00000000-0000-4000-8000-000000000001";

describe("saved-game identity", () => {
  it("requires a lowercase UUID with version 4 and an RFC variant", () => {
    expect(validGameId(gameId)).toBe(true);
    for (const invalid of [
      "",
      gameId.toUpperCase().replace("-4000-", "-4ABC-"),
      gameId.replace("-4000-", "-7000-"),
      gameId.replace("-8000-", "-7000-"),
      gameId + "\n",
      { gameId },
      null,
    ]) {
      expect(validGameId(invalid)).toBe(false);
    }
  });

  it("accepts a title of up to 512 UTF-16 units with visible text", () => {
    for (const title of ["Cedar", "x".repeat(512), "Cedar 🌲"]) {
      expect(validGameTitle(title)).toBe(true);
    }
    for (const title of ["", "   ", "x".repeat(513), "a\uD800b", 7, null]) {
      expect(validGameTitle(title)).toBe(false);
    }
  });
});
