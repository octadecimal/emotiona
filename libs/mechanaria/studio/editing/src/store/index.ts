import type { Readable } from "../readable/index.ts";

export interface Store<Value> extends Readable<Value> {
  // Properties, so that they can be handed on without the store.
  readonly read: () => Value;
  readonly subscribe: (listener: () => void) => () => void;
  /** Tells every listener, unless it is the value it already has. */
  set(value: Value): void;
}

export function createStore<Value>(initial: Value): Store<Value> {
  let value = initial;
  const listeners = new Set<() => void>();
  let turn = 0;
  return {
    read: () => value,
    subscribe(listener) {
      // Its own function, so that one listener can subscribe twice.
      const own = () => {
        listener();
      };
      listeners.add(own);
      return () => {
        listeners.delete(own);
      };
    },
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      const mine = ++turn;
      // The ones there now, without those that one of them removes on the way.
      for (const listener of [...listeners]) {
        // One of them set a newer value, and that has told everyone.
        if (mine !== turn) return;
        if (listeners.has(listener)) listener();
      }
    },
  };
}
