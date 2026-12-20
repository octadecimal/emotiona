import { afterEach, describe, expect, it, vi } from "vitest";
import { onDemand, preloadWhenIdle } from "./on-demand";

const View = () => null;
const missing = () => Promise.reject<typeof View>(new TypeError("404"));

describe("onDemand", () => {
  it("shares a load in progress and the loaded view", async () => {
    const importView = vi.fn(() => Promise.resolve(View));
    const view = onDemand(importView);
    expect(view.loaded()).toBeUndefined();

    const [first, second] = await Promise.all([view.load(), view.load()]);
    expect(first).toBe(View);
    expect(second).toBe(View);
    expect(await view.load()).toBe(View);
    expect(view.loaded()).toBe(View);
    expect(importView).toHaveBeenCalledOnce();
  });

  it("forgets a failed load so the next one can succeed", async () => {
    const importView = vi
      .fn<() => Promise<typeof View>>()
      .mockImplementationOnce(missing)
      .mockResolvedValue(View);
    const view = onDemand(importView);

    await expect(Promise.all([view.load(), view.load()])).rejects.toThrow(
      "404",
    );
    expect(importView).toHaveBeenCalledOnce();
    expect(view.loaded()).toBeUndefined();

    await expect(view.load()).resolves.toBe(View);
    expect(view.loaded()).toBe(View);
  });
});

describe("preloadWhenIdle", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubIdle() {
    const queue = new Map<number, () => void>();
    let id = 0;
    vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
      queue.set((id += 1), callback);
      return id;
    });
    vi.stubGlobal("cancelIdleCallback", (handle: number) =>
      queue.delete(handle),
    );
    return async function runIdle() {
      const ready = [...queue.values()];
      queue.clear();
      for (const callback of ready) callback();
      await new Promise((resolve) => setTimeout(resolve));
    };
  }

  it("loads one view per idle period, and continues after a failure", async () => {
    const runIdle = stubIdle();
    let finish = () => {};
    const slow = vi.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const broken = vi.fn(() => Promise.reject(new TypeError("404")));
    const last = vi.fn(() => Promise.resolve());
    preloadWhenIdle([{ load: slow }, { load: broken }, { load: last }]);
    expect(slow).not.toHaveBeenCalled();

    await runIdle();
    expect(slow).toHaveBeenCalledOnce();
    await runIdle();
    expect(broken).not.toHaveBeenCalled();

    finish();
    await runIdle();
    await runIdle();
    expect(broken).toHaveBeenCalledOnce();
    await runIdle();
    expect(last).toHaveBeenCalledOnce();
  });

  it("stops when it is canceled", async () => {
    const runIdle = stubIdle();
    const first = vi.fn(() => Promise.resolve());
    const second = vi.fn(() => Promise.resolve());
    const cancel = preloadWhenIdle([{ load: first }, { load: second }]);
    await runIdle();
    expect(first).toHaveBeenCalledOnce();
    cancel();
    await runIdle();
    expect(second).not.toHaveBeenCalled();
  });
});
