import { expect, it } from "vitest";
import { readRefreshAttempt, refreshedUrl } from "./refresh-navigation";

const target = {
  sha: "a".repeat(40),
  version: "0.10.0",
  runtimeDigest: "b".repeat(64),
};
const stampEntry = {
  sha: target.sha,
  version: target.version,
  date: "2026-12-14",
  summary: "Update Studio",
  subjects: ["Update Studio"],
};
const running = { runtimeDigest: target.runtimeDigest, entries: [stampEntry] };

it("removes only its refresh marker and preserves the exact recovery URL", () => {
  const href =
    "https://emotiona.test/?_emotiona_refresh=user&save=a%20b&save=x+y#run";
  const attempt = refreshedUrl(href, target);
  expect(attempt).not.toBe(refreshedUrl(href, target));
  expect(readRefreshAttempt(attempt, running)).toEqual({
    succeeded: true,
    cleanUrl: href,
  });
  expect(readRefreshAttempt(href, running)).toBeNull();
});

it("accepts a newer stamp only if it contains the checked target SHA and version", () => {
  const attempt = refreshedUrl("https://emotiona.test/#run", target);
  const newer = { ...stampEntry, sha: "c".repeat(40), version: "0.10.1" };
  expect(
    readRefreshAttempt(attempt, {
      runtimeDigest: "d".repeat(64),
      entries: [newer, stampEntry],
    })?.succeeded,
  ).toBe(true);
  expect(
    readRefreshAttempt(attempt, {
      ...running,
      entries: [newer, { ...stampEntry, sha: "e".repeat(40) }],
    })?.succeeded,
  ).toBe(false);
});

it("recognizes stale HTML and a failed stamp without scheduling another navigation", () => {
  const original = "https://emotiona.test/#run";
  const attempt = refreshedUrl(original, target);
  const stale = {
    runtimeDigest: "a".repeat(64),
    entries: [{ ...stampEntry, version: "0.9.0", sha: "1".repeat(40) }],
  };
  for (const stamp of [
    stale,
    null,
    { ...running, runtimeDigest: "c".repeat(64) },
  ]) {
    expect(readRefreshAttempt(attempt, stamp)).toEqual({
      succeeded: false,
      cleanUrl: original,
    });
  }
});
