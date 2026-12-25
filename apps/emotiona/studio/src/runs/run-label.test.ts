import { describe, expect, it } from "vitest";
import {
  formatCompactSeedCount,
  formatRunLabel,
  formatRunLabels,
} from "./run-label";

describe("run-label", () => {
  it("formats compact seed counts without inferring preset names", () => {
    expect(formatCompactSeedCount(512)).toBe("512");
    expect(formatCompactSeedCount(10_000)).toBe("10k");
    expect(formatCompactSeedCount(100_000)).toBe("100k");
    expect(formatCompactSeedCount(500_000)).toBe("500k");
    expect(formatCompactSeedCount(12_345)).toBe("12,345");
  });

  it("uses local creation time, proven budget, and actual retained rounds", () => {
    const label = formatRunLabel(
      {
        id: "abcdef0123456789abcdef0123456789",
        createdAt: 1700000000,
        seedBudget: 100_000,
        retained: 8_421,
      },
      { locale: "en-US", timeZone: "UTC" },
    );
    expect(label).toContain("Nov 14");
    expect(label).toContain("100k seeds");
    expect(label).toContain("8,421 kept");
    expect(label).not.toContain("Thorough");
    expect(label).not.toContain("abcdef01");
  });

  it("falls back to source and short id when metadata is partial", () => {
    expect(formatRunLabel({ id: "abcdef0123456789abcdef0123456789" })).toBe(
      "Result abcdef01",
    );
    expect(
      formatRunLabel({
        id: "abcdef0123456789abcdef0123456789",
        source: "Saved run",
      }),
    ).toBe("Saved run abcdef01");
  });

  it("marks expired and non-succeeded states", () => {
    const expired = formatRunLabel(
      {
        id: "11111111222222223333333344444444",
        createdAt: 1700000000,
        seedBudget: 10_000,
        available: false,
      },
      { locale: "en-US", timeZone: "UTC" },
    );
    expect(expired).toContain("Expired");

    const failed = formatRunLabel(
      {
        id: "11111111222222223333333344444444",
        createdAt: 1700000000,
        seedBudget: 10_000,
        state: "failed",
      },
      { locale: "en-US", timeZone: "UTC" },
    );
    expect(failed).toContain("Shortfall");
  });

  it("disambiguates colliding labels across a list", () => {
    const labels = formatRunLabels(
      [
        {
          id: "aaaaaaaa111111112222222233333333",
          createdAt: 1700000000,
          seedBudget: 10_000,
          retained: 2048,
        },
        {
          id: "bbbbbbbb111111112222222233333333",
          createdAt: 1700000000,
          seedBudget: 10_000,
          retained: 2048,
        },
        {
          id: "cccccccc111111112222222233333333",
          createdAt: 1700003600,
          seedBudget: 10_000,
          retained: 2048,
        },
      ],
      { locale: "en-US", timeZone: "UTC" },
    );
    expect(labels.get("aaaaaaaa111111112222222233333333")).toContain(
      "aaaaaaaa",
    );
    expect(labels.get("bbbbbbbb111111112222222233333333")).toContain(
      "bbbbbbbb",
    );
    expect(labels.get("cccccccc111111112222222233333333")).not.toContain(
      "cccccccc",
    );
  });
});
