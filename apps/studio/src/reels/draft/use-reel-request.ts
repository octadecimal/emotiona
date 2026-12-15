import { useEffect, useEffectEvent, useState } from "react";

type Result<T> =
  | { status: "idle" | "pending" }
  | { status: "ready"; value: T }
  | { status: "error"; message: string };

/** The signature and sequence keep old completions out even when math returns to A. */
export function useReelRequest<T>(
  key: string | undefined,
  load: (signal: AbortSignal) => Promise<T>,
): Result<T> {
  const [request, setRequest] = useState({ key, sequence: 0 });
  const [completion, setCompletion] = useState<{
    sequence: number;
    result: Result<T>;
  }>();
  if (request.key !== key) setRequest({ key, sequence: request.sequence + 1 });
  const start = useEffectEvent(load);
  const { sequence } = request;

  useEffect(() => {
    if (key === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void start(controller.signal).then(
        (value) => {
          if (!controller.signal.aborted)
            setCompletion({ sequence, result: { status: "ready", value } });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            const message =
              error instanceof Error ? error.message : "Calculation failed.";
            setCompletion({ sequence, result: { status: "error", message } });
          }
        },
      );
    }, 140);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, sequence]);

  if (key === undefined) return { status: "idle" };
  if (request.key !== key || completion?.sequence !== sequence)
    return { status: "pending" };
  return completion.result;
}
