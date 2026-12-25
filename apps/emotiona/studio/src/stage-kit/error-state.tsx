import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { StatusIcon } from "./status-row";

const COPIED_FEEDBACK_MS = 2000;

export function ErrorState({
  title,
  description,
  details,
  onRetry,
  retryLabel = "Try again",
  actions,
  className,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly details?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly retryLabel?: string | undefined;
  readonly actions?: ReactNode | undefined;
  readonly className?: string | undefined;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    },
    [],
  );

  function copyDetails() {
    if (!details) return;
    void navigator.clipboard?.writeText(details).then(
      () => {
        setCopied(true);
        if (timerRef.current !== undefined) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(
          () => setCopied(false),
          COPIED_FEEDBACK_MS,
        );
      },
      () => undefined,
    );
  }

  const hasActions = Boolean(onRetry || details || actions);
  return (
    <div className={className ? `ui-error ${className}` : "ui-error"}>
      <div className="ui-error-head">
        <StatusIcon status="failed" />
        {description ? (
          <div className="ui-error-copy" role="alert">
            <p className="ui-error-title">{title}</p>{" "}
            <p className="ui-error-detail">{description}</p>
          </div>
        ) : (
          <div className="ui-error-copy">
            <p className="ui-error-title" role="alert">
              {title}
            </p>
          </div>
        )}
      </div>
      {hasActions && (
        <div className="ui-error-actions">
          {onRetry && (
            <button
              type="button"
              className="button button-secondary"
              onClick={onRetry}
            >
              {retryLabel}
            </button>
          )}
          {actions}
          {details && (
            <button type="button" className="button" onClick={copyDetails}>
              {copied ? "Copied" : "Copy details"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
