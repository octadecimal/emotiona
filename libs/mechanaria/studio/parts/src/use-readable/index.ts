import { useCallback, useSyncExternalStore } from "react";

interface Readable<Value> {
  read(): Value;
  subscribe(listener: () => void): () => void;
}

export function useReadable<Value>(source: Readable<Value>): Value {
  const read = useCallback(() => source.read(), [source]);
  const subscribe = useCallback(
    (listener: () => void) => source.subscribe(listener),
    [source],
  );
  return useSyncExternalStore(subscribe, read, read);
}
