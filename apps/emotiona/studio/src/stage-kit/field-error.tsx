import type { ReactNode } from "react";

export function FieldError({
  id,
  children,
  className,
}: {
  readonly id?: string | undefined;
  readonly children?: ReactNode | undefined;
  readonly className?: string | undefined;
}) {
  if (!children) return null;
  return (
    <p
      id={id}
      className={className ? `ui-field-error ${className}` : "ui-field-error"}
      role="alert"
    >
      {children}
    </p>
  );
}
