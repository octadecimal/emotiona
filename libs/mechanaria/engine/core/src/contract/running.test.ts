import { describe, expect, it } from "vitest";
import { createRunning, type Data, type Offer } from "./index.ts";

const offer: Offer = {
  triggers: { spin: { with: {}, finishes: "stopped" } },
  events: { reelStopped: { with: {} }, stopped: { with: {} } },
  reads: { isSpinning: { with: {}, gives: "boolean" } },
};

function reels() {
  const heard: [string, Data][] = [];
  let finish: (data?: Data) => void = () => {};
  let fail: (error: Error) => void = () => {};
  let drawn = 0;
  const running = createRunning(offer, (announce) => ({
    triggers: {
      spin: () =>
        new Promise<Data | void>((resolve, reject) => {
          announce("reelStopped", { reel: 0 });
          finish = resolve;
          fail = reject;
        }),
    },
    reads: { isSpinning: () => true },
    snap: () => void (drawn += 1),
  }));
  const stop = running.listen((event, data) => heard.push([event, data]));
  return {
    running,
    heard,
    stop,
    finish: (data?: Data) => finish(data),
    fail: (error: Error) => fail(error),
    drawn: () => drawn,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a running module", () => {
  it("announces the finishing event, then resolves with what it carries", async () => {
    const { running, heard, finish } = reels();
    const call = running.call("spin");
    expect(heard).toEqual([["reelStopped", { reel: 0 }]]);
    finish({ grid: ["A"] });
    await expect(call).resolves.toEqual({ grid: ["A"] });
    expect(heard.at(-1)).toEqual(["stopped", { grid: ["A"] }]);
  });

  it("never finishes a trigger that a snap cut short", async () => {
    const { running, heard, finish, drawn } = reels();
    let settled = false;
    void running.call("spin").finally(() => (settled = true));
    running.snap();
    expect(drawn()).toBe(1);
    finish();
    await settle();
    expect(settled).toBe(false);
    expect(heard.map(([event]) => event)).toEqual(["reelStopped"]);
  });

  it("never settles a trigger that fails after a snap cut it short", async () => {
    const { running, fail } = reels();
    let settled = false;
    const settles = () => (settled = true);
    running.call("spin").then(settles, settles);
    running.snap();
    fail(new Error("cut"));
    await settle();
    expect(settled).toBe(false);
  });

  it("finishes a trigger that is called after a snap", async () => {
    const { running, finish } = reels();
    running.snap();
    const call = running.call("spin");
    finish();
    await expect(call).resolves.toEqual({});
  });

  it("rejects when a trigger fails, and announces no finish", async () => {
    const { running, heard, fail } = reels();
    const call = running.call("spin");
    fail(new Error("no strip"));
    await expect(call).rejects.toThrow("no strip");
    expect(heard).toHaveLength(1);
  });

  it("refuses names it does not publish", async () => {
    const { running } = reels();
    await expect(running.call("explode")).rejects.toThrow("explode");
    await expect(running.call("constructor")).rejects.toThrow("constructor");
    expect(() => running.read("constructor")).toThrow("constructor");
    expect(running.read("isSpinning")).toBe(true);
    const noisy = createRunning(offer, (announce) => ({
      triggers: { spin: () => announce("exploded") },
    }));
    await expect(noisy.call("spin")).rejects.toThrow("exploded");
  });

  it("stops telling a listener that left", async () => {
    const { running, heard, stop, finish } = reels();
    stop();
    const call = running.call("spin");
    finish();
    await call;
    expect(heard).toEqual([]);
  });
});
