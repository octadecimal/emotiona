import { useEffect, useState } from "react";
import type { ComponentPropsWithRef } from "react";

const DEFAULT_DELAY_MS = 300;
const DEFAULT_WIDTHS = [72, 54, 64, 48] as const;

export function SkeletonBar({
  width,
  height,
  radius,
  className,
  style,
  ...props
}: ComponentPropsWithRef<"span"> & {
  readonly width?: string | number | undefined;
  readonly height?: string | number | undefined;
  readonly radius?: string | number | undefined;
}) {
  return (
    <span
      {...props}
      className={className ? `ui-skeleton ${className}` : "ui-skeleton"}
      aria-hidden="true"
      style={{
        ...style,
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(radius !== undefined ? { borderRadius: radius } : {}),
      }}
    />
  );
}

export function Skeleton({
  rows = 3,
  label,
  delayMs = DEFAULT_DELAY_MS,
  showIcon = true,
  rowWidths = DEFAULT_WIDTHS,
  className,
  ...props
}: ComponentPropsWithRef<"div"> & {
  readonly rows?: number | undefined;
  /** Live status announcement for assistive technology while loading. */
  readonly label?: string | undefined;
  /** Delay before painting skeleton bars (defaults to 300ms per style guide). */
  readonly delayMs?: number | undefined;
  readonly showIcon?: boolean | undefined;
  readonly rowWidths?: readonly number[] | undefined;
}) {
  const [visible, setVisible] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  const count = Math.max(1, rows);
  return (
    <div
      {...props}
      className={
        className ? `ui-skeleton-group ${className}` : "ui-skeleton-group"
      }
      aria-busy="true"
    >
      {label && (
        <span className="ui-sr-only" role="status">
          {label}
        </span>
      )}
      {visible && (
        <div className="ui-skeleton-rows" aria-hidden="true">
          {Array.from({ length: count }, (_, index) => {
            const width =
              rowWidths[index % rowWidths.length] ?? DEFAULT_WIDTHS[0];
            return (
              <div key={index} className="ui-skeleton-row">
                {showIcon && <span className="ui-skeleton ui-skeleton-icon" />}
                <span
                  className="ui-skeleton ui-skeleton-bar"
                  style={{ width: `${width}%` }}
                />
                <span className="ui-skeleton-spacer" />
                <span className="ui-skeleton ui-skeleton-end" />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
