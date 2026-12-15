import { useEffect, useState } from "react";
import type { ReactNode } from "react";

export function RetryCalculation({
  at,
  onRetry,
  children,
}: {
  at: number;
  onRetry: () => void;
  children: ReactNode;
}) {
  const [now, setNow] = useState(Date.now);
  const waiting = now < at;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(at - now, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [at, now, waiting]);
  return (
    <>
      <button
        type="button"
        className="button button-secondary"
        disabled={waiting}
        onClick={onRetry}
      >
        {children}
      </button>
      {waiting && <p role="status">Retry available after the service wait.</p>}
    </>
  );
}
