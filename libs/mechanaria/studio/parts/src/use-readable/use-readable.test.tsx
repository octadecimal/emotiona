import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useReadable } from "./index.ts";

it("reads the current snapshot and follows the active source until unmount", () => {
  function source(initial: number) {
    return {
      value: initial,
      listeners: new Set<() => void>(),
      read() {
        return this.value;
      },
      subscribe(listener: () => void) {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      },
      write(value: number) {
        this.value = value;
        this.listeners.forEach((listener) => listener());
      },
    };
  }
  const first = source(1);
  const next = source(3);
  const { result, rerender, unmount } = renderHook(useReadable, {
    initialProps: first,
  });
  expect(result.current).toBe(1);
  act(() => first.write(2));
  expect(result.current).toBe(2);
  rerender(next);
  expect(first.listeners.size).toBe(0);
  expect(result.current).toBe(3);
  act(() => next.write(4));
  expect(result.current).toBe(4);
  unmount();
  expect(next.listeners.size).toBe(0);
});

it("reads a change made before the subscriber was attached", () => {
  let value = 0;
  const { result } = renderHook(useReadable, {
    initialProps: {
      read: () => value,
      subscribe: () => {
        value = 1;
        return () => {
          value = 2;
        };
      },
    },
  });
  expect(result.current).toBe(1);
});
