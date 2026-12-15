import { useEffect, useEffectEvent, useState } from "react";
import { SymbolContractError } from "../index";

interface Completed<T> {
  readonly key: string;
  readonly owner: object;
  readonly value?: T;
  readonly error?: string;
  readonly path?: string;
}

/** Render results only for the latest request and adapter, even if abort is ignored. */
export function useProjection<T>(
  key: string | null,
  owner: object,
  run: (signal: AbortSignal) => T | Promise<T>,
  editing: boolean,
) {
  const [result, setResult] = useState<Completed<T>>();
  const [baseline, setBaseline] = useState<Completed<T>>();
  const [latest, setLatest] = useState<Completed<T>>();
  const current = result?.key === key && result.owner === owner ? result : null;
  const request = useEffectEvent(run);

  useEffect(() => {
    if (key === null || current) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function calculate(requestKey: string) {
      try {
        const value = await request(signal);
        if (signal.aborted) return;
        const completed = { key: requestKey, owner, value };
        setResult(completed);
        setLatest(completed);
        setBaseline((previous) =>
          previous?.owner === owner ? previous : completed,
        );
      } catch (error) {
        if (signal.aborted) return;
        setResult({
          key: requestKey,
          owner,
          error: error instanceof Error ? error.message : "Calculation failed.",
          ...(error instanceof SymbolContractError && error.path
            ? { path: error.path }
            : {}),
        });
      }
    }

    // Leave a paint opportunity for the precise field and local feedback.
    const timer = window.setTimeout(
      () => void calculate(key),
      editing ? 120 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, owner, editing, current]);

  return {
    value: current?.value,
    error: current?.error,
    path: current?.path,
    pending: key !== null && !current,
    baseline: baseline?.owner === owner ? baseline.value : undefined,
    latest: latest?.owner === owner ? latest.value : undefined,
  };
}
