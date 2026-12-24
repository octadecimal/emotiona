import { useCallback, useEffect, useRef, useState } from "react";

const COPIED_FEEDBACK_MS = 1500;

/** Copies text and reports the outcome. A browser can block the clipboard. */
export function useCopy() {
  const [state, setState] = useState<"idle" | "copied" | "blocked">("idle");
  const timer = useRef<number | undefined>(undefined);
  const attempt = useRef(0);

  const reset = useCallback(() => {
    attempt.current += 1;
    window.clearTimeout(timer.current);
    setState("idle");
  }, []);
  useEffect(
    () => () => {
      attempt.current += 1;
      window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(async (text: string) => {
    attempt.current += 1;
    const current = attempt.current;
    window.clearTimeout(timer.current);
    let next: "copied" | "blocked" = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      next = "blocked";
    }
    if (attempt.current !== current) return;
    setState(next);
    if (next === "copied")
      timer.current = window.setTimeout(
        () => setState("idle"),
        COPIED_FEEDBACK_MS,
      );
  }, []);

  return { state, copy, reset };
}
