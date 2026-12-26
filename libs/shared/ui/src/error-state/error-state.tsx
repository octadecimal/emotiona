import { useEffect, useRef, useState } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Button } from "../button/index.ts";
import { Status } from "../status/index.ts";

const COPIED_FEEDBACK_MS = 2000;

export function ErrorState({
  title,
  description,
  details,
  onRetry,
  retryLabel = "Try again",
  actions,
  className,
  ...props
}: Omit<ComponentPropsWithRef<"div">, "title"> & {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly details?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly retryLabel?: string | undefined;
  readonly actions?: ReactNode | undefined;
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
    <div
      {...props}
      className={className ? `ui-error ${className}` : "ui-error"}
    >
      <div className="ui-error-head">
        <Status status="failed" />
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
            <Button type="button" variant="secondary" onClick={onRetry}>
              {retryLabel}
            </Button>
          )}
          {actions}
          {details && (
            <Button type="button" onClick={copyDetails}>
              {copied ? "Copied" : "Copy details"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
