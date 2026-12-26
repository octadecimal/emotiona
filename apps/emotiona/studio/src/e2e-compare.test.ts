import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCompareArgs } from "../e2e/compare/options.ts";
import { fixedTime, pinDate, pinTimes } from "../e2e/compare/times.ts";
import {
  exitCode,
  judge,
  pictureFile,
  summarize,
} from "../e2e/compare/verdict.ts";
import type { Shot } from "../e2e/compare/verdict.ts";

/** A PNG header with the given size, followed by any payload. */
function png(width: number, height: number, payload = "a"): Buffer {
  const header = Buffer.alloc(24);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.from(payload)]);
}

const shots: readonly Shot[] = [
  { screen: "home", width: 1440 },
  { screen: "home", width: 390 },
];

let dir = "";

async function put(side: "base" | "head", shot: Shot, picture: Buffer) {
  await mkdir(join(dir, side), { recursive: true });
  await writeFile(join(dir, pictureFile(side, shot)), picture);
}

async function putAll() {
  for (const shot of shots) {
    await put("base", shot, png(shot.width, 900));
    await put("head", shot, png(shot.width, 900));
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "compare-test-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("judging the pictures", () => {
  it("passes identical pictures", async () => {
    await putAll();
    const results = await judge(dir, shots, new Map());
    expect(results.map((result) => result.outcome)).toEqual(["same", "same"]);
    expect(exitCode(results, false)).toBe(0);
  });

  it("reports any byte that differs", async () => {
    await putAll();
    await put("head", { screen: "home", width: 390 }, png(390, 900, "b"));
    const results = await judge(dir, shots, new Map());
    expect(results.map((result) => result.outcome)).toEqual([
      "same",
      "different",
    ]);
    expect(exitCode(results, false)).toBe(1);
  });

  it("reports a page that grew taller as different", async () => {
    await putAll();
    await put("head", { screen: "home", width: 390 }, png(390, 901));
    const results = await judge(dir, shots, new Map());
    expect(results[1]?.outcome).toBe("different");
  });

  it("reports growth even when rounding produces identical phone pictures", async () => {
    await putAll();
    await writeFile(join(dir, "base/home@390.height.json"), "[881,900]");
    await writeFile(join(dir, "head/home@390.height.json"), "[891,900]");
    const results = await judge(dir, shots, new Map());
    expect(results[1]?.outcome).toBe("different");
  });

  it.each(["base", "head"] as const)(
    "fails when the %s picture is missing",
    async (side) => {
      await putAll();
      await rm(join(dir, pictureFile(side, { screen: "home", width: 1440 })));
      const results = await judge(dir, shots, new Map());
      expect(results[0]).toMatchObject({
        outcome: "failed",
        reason: `the ${side} picture is missing`,
      });
      expect(exitCode(results, false)).toBe(2);
    },
  );

  it("fails a picture of the wrong width, even on both sides", async () => {
    await putAll();
    await put("base", { screen: "home", width: 390 }, png(400, 900));
    await put("head", { screen: "home", width: 390 }, png(400, 900));
    const results = await judge(dir, shots, new Map());
    expect(results[1]).toMatchObject({
      outcome: "failed",
      reason: "the base picture is 400px wide, not 390px",
    });
  });

  it("fails a file that is not a picture", async () => {
    await putAll();
    await put("head", { screen: "home", width: 1440 }, Buffer.from("oops"));
    const results = await judge(dir, shots, new Map());
    expect(results[0]).toMatchObject({
      outcome: "failed",
      reason: "the head picture is not a PNG",
    });
  });

  it("fails a shot that could not be taken, whatever is on disk", async () => {
    await putAll();
    const results = await judge(
      dir,
      shots,
      new Map([["home@1440", "base: the page crashed"]]),
    );
    expect(results[0]).toMatchObject({
      outcome: "failed",
      reason: "base: the page crashed",
    });
  });

  it("fails when there is nothing to judge", () => {
    expect(exitCode([], false)).toBe(2);
  });
});

describe("the summary", () => {
  it("never words a partial run as a full pass", async () => {
    await putAll();
    const results = await judge(dir, shots, new Map());
    expect(summarize(results, undefined).at(-1)).toBe(
      "FULL RUN: no difference in 2 pictures.",
    );
    expect(summarize(results, ["home"]).at(-1)).toBe(
      "PARTIAL RUN, NOT A FULL PASS: no difference in the 2 pictures of home.",
    );
    expect(exitCode(results, true)).toBe(3);
  });
});

describe("the command's options", () => {
  const names = ["home", "menu"];

  it("takes two commits", () => {
    expect(parseCompareArgs(["main", "HEAD"], names)).toEqual({
      kind: "compare",
      base: "main",
      head: "HEAD",
      only: undefined,
    });
  });

  it("takes named screens", () => {
    expect(
      parseCompareArgs(["a", "b", "--only", "menu,home"], names),
    ).toMatchObject({ only: ["menu", "home"] });
    expect(parseCompareArgs(["a", "b", "--only=menu"], names)).toMatchObject({
      only: ["menu"],
    });
  });

  it("rechecks an earlier run's pictures", () => {
    expect(parseCompareArgs(["--recheck", "some/run"], names)).toEqual({
      kind: "recheck",
      folder: "some/run",
    });
  });

  it.each([
    [[]],
    [["main"]],
    [["a", "b", "c"]],
    [["a", "b", "--only"]],
    [["a", "b", "--only", "nope"]],
    [["a", "b", "--only="]],
    [["a", "b", "--onyl", "home"]],
    [["--recheck"]],
    [["a", "--recheck", "run"]],
  ])("rejects %j", (args) => {
    expect(() => parseCompareArgs(args, names)).toThrow();
  });
});

describe("server times", () => {
  const now = Date.UTC(2026, 6, 4, 10, 20, 30);
  const second = now / 1000;
  const pinned = fixedTime.getTime() / 1000;

  it("pins times near now to the page's clock, keeping their distance", () => {
    const reply = JSON.stringify({
      createdAt: second - 7,
      expiresAt: second + 86_400,
      loggedInAt: now + 3,
      sessions: [second],
      seen: new Date(now).toISOString(),
    });
    expect(JSON.parse(pinTimes(reply, now))).toEqual({
      createdAt: pinned,
      expiresAt: pinned + 86_400,
      loggedInAt: fixedTime.getTime(),
      sessions: [pinned],
      seen: fixedTime.toISOString(),
    });
  });

  it("leaves every other number and text alone", () => {
    const reply =
      '{"payout":20000000,"cap":"1783159230","big":18446744073709551615,"old":1600000000,"ratio":1783159230.5,"on":"2020-01-01T00:00:00Z"}';
    expect(pinTimes(reply, now)).toBe(reply);
  });

  it("pins a reply's Date header, which Studio sets its clock by", () => {
    const headers = {
      "content-type": "application/json",
      date: new Date(now).toUTCString(),
      "cache-control": "no-store",
    };
    expect(pinDate(headers)).toEqual({
      "content-type": "application/json",
      date: fixedTime.toUTCString(),
      "cache-control": "no-store",
    });
  });

  it("adds no Date header to a reply without one", () => {
    expect(pinDate({ "content-type": "text/plain" })).toEqual({
      "content-type": "text/plain",
    });
  });
});
