import { useEffectEvent, useLayoutEffect, useState } from "react";
import { SymbolContractError, SymbolServiceError } from "../index";

interface RequestIdentity {
  readonly key: string | null;
  readonly owner: object;
}

export function calculationFailure(error: unknown) {
  const delay =
    error instanceof SymbolServiceError && error.code === "service_busy"
      ? (error.retryAfterSeconds ?? 0)
      : 0;
  return {
    message: error instanceof Error ? error.message : "Calculation failed.",
    path: error instanceof SymbolContractError ? error.path : null,
    retryAt: Date.now() + delay * 1000,
  };
}

interface Completed<T> {
  readonly identity: RequestIdentity;
  readonly value?: T;
  readonly failure?: ReturnType<typeof calculationFailure>;
}

/** A repeated key after an edit is a new request, even when abort is ignored. */
export function useProjection<T>(
  key: string | null,
  owner: object,
  run: (signal: AbortSignal) => T | Promise<T>,
  editing: boolean,
) {
  const [identity, setIdentity] = useState<RequestIdentity>({ key, owner });
  const [result, setResult] = useState<Completed<T>>();
  const [baseline, setBaseline] = useState<Completed<T>>();
  const [latest, setLatest] = useState<Completed<T>>();
  if (identity.key !== key || identity.owner !== owner)
    setIdentity({ key, owner });
  const current =
    identity.key === key &&
    identity.owner === owner &&
    result?.identity === identity
      ? result
      : null;
  const request = useEffectEvent(run);

  useLayoutEffect(() => {
    if (identity.key === null || current) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function calculate() {
      try {
        const value = await request(signal);
        if (signal.aborted) return;
        const completed = { identity, value };
        setResult(completed);
        setLatest(completed);
        setBaseline((previous) =>
          previous?.identity.owner === owner ? previous : completed,
        );
      } catch (error) {
        if (!signal.aborted)
          setResult({ identity, failure: calculationFailure(error) });
      }
    }

    const timer = window.setTimeout(() => void calculate(), editing ? 120 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [identity, owner, editing, current]);

  return {
    value: current?.value,
    error: current?.failure?.message,
    path: current?.failure?.path,
    retryAt: current?.failure?.retryAt,
    retry: () => {
      if (current?.failure && Date.now() >= current.failure.retryAt)
        setIdentity({ key, owner });
    },
    pending: key !== null && !current,
    baseline: baseline?.identity.owner === owner ? baseline.value : undefined,
    latest: latest?.identity.owner === owner ? latest.value : undefined,
  };
}
