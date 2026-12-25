import type { OnDemand } from "../model/registry";

export function onDemand<Value>(
  importValue: () => Promise<Value>,
): OnDemand<Value> {
  let loading: Promise<Value> | undefined;
  let loaded: Value | undefined;
  return {
    load() {
      loading ??= importValue().then(
        (value) => (loaded = value),
        (error: unknown) => {
          loading = undefined;
          throw error;
        },
      );
      return loading;
    },
    loaded: () => loaded,
  };
}

/** Loads early and stays silent: a visit reports its own failure. */
export function preload(code: Pick<OnDemand<unknown>, "load">): Promise<void> {
  return code.load().then(
    () => undefined,
    () => undefined,
  );
}

function whenIdle(callback: () => void): () => void {
  if (typeof globalThis.requestIdleCallback === "function") {
    const handle = requestIdleCallback(callback);
    return () => cancelIdleCallback(handle);
  }
  // Safari has no idle callback.
  const handle = setTimeout(callback, 500);
  return () => clearTimeout(handle);
}

/** Preloads one item per idle period. Returns a function that stops it. */
export function preloadWhenIdle(
  items: readonly Pick<OnDemand<unknown>, "load">[],
): () => void {
  let stopped = false;
  let cancelIdle = () => {};
  function next(index: number) {
    const item = items[index];
    if (stopped || !item) return;
    cancelIdle = whenIdle(() => {
      void preload(item).then(() => next(index + 1));
    });
  }
  next(0);
  return () => {
    stopped = true;
    cancelIdle();
  };
}
