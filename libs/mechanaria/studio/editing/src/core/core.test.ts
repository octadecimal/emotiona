import { describe, expect, it } from "vitest";
import { formatMoney } from "./index.ts";

describe("what editing passes on from the core", () => {
  it("has the way to write money", () => {
    expect(formatMoney("300", { currency: "USD", language: "en" })).toBe(
      "$3.00",
    );
  });
});
