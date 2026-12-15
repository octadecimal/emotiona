import { describe, expect, it } from "vitest";
import { readReleaseSnapshot, readStampedRelease } from "./snapshot";

const latest = {
  sha: "a".repeat(40),
  version: "0.18.0",
  date: "2026-12-14",
  summary: "feat: preserve <this> text & symbols",
  pr: 46,
  subjects: ["feat: preserve <this> text & symbols", "docs: update the plan"],
};
const root = {
  sha: "b".repeat(40),
  version: "0.0.0",
  date: "2026-09-01",
  summary: "Initialize Emotiona",
  subjects: ["Initialize Emotiona"],
};
const snapshot = { runtimeDigest: "1".repeat(64), entries: [latest, root] };

function stampedDocument(
  body: string,
  type = "application/json",
  kind: string | null = "release",
) {
  const doc = document.implementation.createHTMLDocument();
  const stamp = doc.createElement("script");
  stamp.id = "emotiona-release-history";
  stamp.type = type;
  if (kind !== null) stamp.dataset.buildKind = kind;
  stamp.textContent = body;
  doc.head.append(stamp);
  return doc;
}

describe("the running build stamp", () => {
  it.each(["release", "preview"])(
    "accepts an explicitly stamped %s",
    (kind) => {
      expect(
        readStampedRelease(
          stampedDocument(JSON.stringify(snapshot), "application/json", kind),
        ),
      ).toEqual({ kind, snapshot });
    },
  );

  it.each([null, "Release", "production"])(
    "uses Development for build kind %s",
    (kind) => {
      expect(
        readStampedRelease(
          stampedDocument(JSON.stringify(snapshot), "application/json", kind),
        ),
      ).toEqual({ kind: "development", snapshot: null });
    },
  );

  it("preserves integration order, plain text and optional PR numbers", () => {
    expect(
      readReleaseSnapshot(stampedDocument(JSON.stringify(snapshot))),
    ).toEqual(snapshot);
  });

  it("skips absent, non-JSON and malformed stamps", () => {
    expect(readReleaseSnapshot(document)).toBeNull();
    expect(
      readReleaseSnapshot(
        stampedDocument(JSON.stringify(snapshot), "text/javascript"),
      ),
    ).toBeNull();
    expect(readReleaseSnapshot(stampedDocument("{"))).toBeNull();
    expect(readStampedRelease(stampedDocument("{"))).toEqual({
      kind: "development",
      snapshot: null,
    });
  });

  it.each([
    ["empty history", { ...snapshot, entries: [] }],
    ["invalid runtime digest", { ...snapshot, runtimeDigest: "G".repeat(64) }],
    ["duplicate releases", { ...snapshot, entries: [latest, latest] }],
    ["duplicate PRs", { ...snapshot, entries: [latest, { ...root, pr: 46 }] }],
    ["oldest-first entries", { ...snapshot, entries: [root, latest] }],
    [
      "duplicate versions",
      { ...snapshot, entries: [latest, { ...root, version: latest.version }] },
    ],
  ])("rejects %s", (_name, value) => {
    expect(
      readReleaseSnapshot(stampedDocument(JSON.stringify(value))),
    ).toBeNull();
  });

  it.each([
    ["invalid SHA", { sha: "A".repeat(40) }],
    ["invalid PR", { pr: "1/../../" }],
    ["non-integral PR", { pr: 1.1 }],
    ["invalid date", { date: "2026-02-29" }],
    ["invalid version", { version: "v0.18.0" }],
    ["invalid subject", { subjects: ["Original subject", null] }],
    ["empty summary", { summary: " " }],
  ])(
    "rejects the entire snapshot for an entry with %s",
    (_name, invalidFields) => {
      const invalid = {
        ...snapshot,
        entries: [latest, { ...root, ...invalidFields }],
      };
      expect(
        readReleaseSnapshot(stampedDocument(JSON.stringify(invalid))),
      ).toBeNull();
    },
  );
});
