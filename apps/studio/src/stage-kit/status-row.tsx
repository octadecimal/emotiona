import type { ReactNode } from "react";

export type StatusValue = "passed" | "attention" | "failed" | "skipped";

const defaultStatusLabels: Readonly<Record<StatusValue, string>> = {
  passed: "Passed",
  attention: "Needs attention",
  failed: "Failed",
  skipped: "Skipped",
};

export function StatusIcon({
  status,
  label,
  className,
}: {
  readonly status: StatusValue;
  /** Accessible name for the status icon. Omit when adjacent text already states it. */
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}) {
  const classes = className ? `ui-status ${className}` : "ui-status";
  if (label) {
    return (
      <span
        className={classes}
        data-status={status}
        role="img"
        aria-label={label}
      />
    );
  }
  return <span className={classes} data-status={status} aria-hidden="true" />;
}

export function StatusRow({
  status,
  label,
  value,
  valueEmphasis = "neutral",
  statusLabel,
  trailing,
  className,
}: {
  readonly status: StatusValue;
  readonly label: ReactNode;
  readonly value?: ReactNode | undefined;
  readonly valueEmphasis?: "neutral" | "attention" | undefined;
  /** Pass "" to hide the icon from assistive technology when label/value already announces it. */
  readonly statusLabel?: string | undefined;
  readonly trailing?: ReactNode | undefined;
  readonly className?: string | undefined;
}) {
  const iconLabel =
    statusLabel === undefined ? defaultStatusLabels[status] : statusLabel;
  return (
    <div
      className={className ? `ui-status-row ${className}` : "ui-status-row"}
      data-status={status}
    >
      <StatusIcon status={status} label={iconLabel || undefined} />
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
