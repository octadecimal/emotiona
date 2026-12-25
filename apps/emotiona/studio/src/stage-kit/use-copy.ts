import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const COPIED_FEEDBACK_MS = 1500;

type CopyState = "idle" | "copied" | "blocked";

/**
 * Copies text and reports the outcome. When the browser blocks the clipboard,
 * the text in `field` is selected so it can be copied by hand.
 */
export function useCopy<
  Field extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement,
>() {
  // An object, so a second blocked copy selects the field again.
  const [result, setResult] = useState<{ readonly state: CopyState }>({
    state: "idle",
  });
  const field = useRef<Field>(null);
  const timer = useRef<number | undefined>(undefined);
  const attempt = useRef(0);

  const reset = useCallback(() => {
    attempt.current += 1;
    window.clearTimeout(timer.current);
    setResult({ state: "idle" });
  }, []);
  useEffect(
    () => () => {
      attempt.current += 1;
      window.clearTimeout(timer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    if (result.state !== "blocked") return;
    field.current?.focus();
    field.current?.select();
  }, [result]);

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
    setResult({ state: next });
    if (next === "copied")
      timer.current = window.setTimeout(
        () => setResult({ state: "idle" }),
        COPIED_FEEDBACK_MS,
      );
  }, []);

  return { state: result.state, copy, reset, field };
}
