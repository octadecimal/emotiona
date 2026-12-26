import { describe, expect, it } from "vitest";
import { createStore } from "./index.ts";

describe("a store", () => {
  it("does not call a listener that another one unsubscribed just now", () => {
    const store = createStore(0);
    const heard: string[] = [];
    store.subscribe(() => {
      heard.push("first");
      stopSecond();
    });
    const stopSecond = store.subscribe(() => {
      heard.push("second");
    });

    store.set(1);

    expect(heard).toEqual(["first"]);
  });

  it("tells each listener the newest value once when one sets another", () => {
    const store = createStore(0);
    const heard: [string, number][] = [];
    store.subscribe(() => {
      heard.push(["first", store.read()]);
      if (store.read() === 1) {
        stopThird();
        store.set(2);
      }
    });
    store.subscribe(() => {
      heard.push(["second", store.read()]);
    });
    const stopThird = store.subscribe(() => {
      heard.push(["third", store.read()]);
    });

    store.set(1);

    expect(heard).toEqual([
      ["first", 1],
      ["first", 2],
      ["second", 2],
    ]);
  });
});
