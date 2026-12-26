import type { ComponentPropsWithRef, ReactNode } from "react";

export type StatusValue = "passed" | "attention" | "failed" | "skipped";

const defaultStatusLabels: Readonly<Record<StatusValue, string>> = {
  passed: "Passed",
  attention: "Needs attention",
  failed: "Failed",
  skipped: "Skipped",
};

type StatusNameAttribute = "aria-label" | "aria-labelledby" | "aria-hidden";

export function statusClassName(className?: string): string {
  return className ? `ui-status ${className}` : "ui-status";
}

export function Status({
  status,
  label,
  className,
  ...props
}: Omit<ComponentPropsWithRef<"span">, StatusNameAttribute | "role"> &
  Partial<Record<StatusNameAttribute, never>> & {
    readonly status: StatusValue;
    /** Accessible name for the status icon. Omit when adjacent text already states it. */
    readonly label?: string | undefined;
  }) {
  const classes = statusClassName(className);
  if (label) {
    return (
      <span
        {...props}
        className={classes}
        data-status={status}
        role="img"
        aria-label={label}
      />
    );
  }
  return (
    <span
      {...props}
      className={classes}
      data-status={status}
      aria-hidden="true"
    />
  );
}

export { Status as StatusIcon };

export function StatusRow({
  status,
  label,
  value,
  valueEmphasis = "neutral",
  statusLabel,
  trailing,
  className,
  ...props
}: ComponentPropsWithRef<"div"> & {
  readonly status: StatusValue;
  readonly label: ReactNode;
  readonly value?: ReactNode | undefined;
  readonly valueEmphasis?: "neutral" | "attention" | undefined;
  /** Pass "" to hide the icon from assistive technology when label/value already announces it. */
  readonly statusLabel?: string | undefined;
  readonly trailing?: ReactNode | undefined;
}) {
  const iconLabel =
    statusLabel === undefined ? defaultStatusLabels[status] : statusLabel;
  return (
    <div
      {...props}
      className={className ? `ui-status-row ${className}` : "ui-status-row"}
      data-status={status}
    >
      <Status status={status} label={iconLabel || undefined} />
      <div className="ui-status-row-main">
        <span className="ui-status-row-label">{label}</span>
        {value !== undefined && (
          <span
            className="ui-status-row-value"
            data-emphasis={
              valueEmphasis === "attention" ? "attention" : undefined
            }
          >
            {value}
          </span>
        )}
      </div>
      {trailing}
    </div>
  );
}
