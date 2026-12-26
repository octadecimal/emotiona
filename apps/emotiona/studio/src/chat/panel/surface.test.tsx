import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const key = "emotiona:studio-chat-pinned";

/** A new surface, as a freshly loaded page makes it. */
async function surface() {
  const { createChatSurface } = await import("./surface");
  return createChatSurface();
}

const windowFits = (fits: boolean) =>
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: fits })),
  );

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  windowFits(true);
});
afterEach(() => vi.unstubAllGlobals());

describe("the chat's pin", () => {
  it("is remembered on this device", async () => {
    (await surface()).pin(true);
    expect(localStorage.getItem(key)).toBe("1");
    vi.resetModules();
    expect((await surface()).pinned.get()).toBe(true);
  });

  it("lasts until the page closes with storage blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const first = await surface();
    expect(first.pinned.get()).toBe(false);
    first.pin(true);
    expect((await surface()).pinned.get()).toBe(true);
    vi.restoreAllMocks();
  });

  it("opens with its game, as the column or the whole conversation", async () => {
    localStorage.setItem(key, "1");
    const wide = await surface();
    wide.restore(false);
    expect([wide.open.get(), wide.expanded.get()]).toEqual([true, true]);

    windowFits(false);
    const narrow = await surface();
    narrow.restore(false);
    expect([narrow.open.get(), narrow.expanded.get()]).toEqual([true, true]);

    const phone = await surface();
    phone.restore(true);
    expect(phone.open.get()).toBe(false);
  });

  it("is the whole conversation while pinned, so no width changes it", async () => {
    const chat = await surface();
    chat.pin(true);
    expect(chat.expanded.get()).toBe(true);
    chat.close();
    chat.show(false);
    expect(chat.expanded.get()).toBe(true);
  });

  it("leaves a phone's chat as it is unpinned", async () => {
    localStorage.setItem(key, "1");
    windowFits(false);
    const chat = await surface();
    chat.show(true);
    expect([chat.open.get(), chat.expanded.get()]).toEqual([true, false]);
  });

  it("stays shut with its game while unpinned", async () => {
    const chat = await surface();
    chat.restore(false);
    expect(chat.open.get()).toBe(false);
  });

  it("stays set while the chat is hidden, and unpins to the bar", async () => {
    const chat = await surface();
    chat.pin(true);
    chat.close();
    expect([chat.open.get(), chat.pinned.get()]).toEqual([false, true]);
    chat.show(false);
    chat.pin(false);
    expect([chat.open.get(), chat.expanded.get()]).toEqual([true, false]);
    expect(localStorage.getItem(key)).toBe("0");
  });
});
