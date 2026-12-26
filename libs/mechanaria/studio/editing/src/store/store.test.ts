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
});
