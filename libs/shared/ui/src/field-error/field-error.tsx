import type { ComponentPropsWithRef } from "react";

export function FieldError({
  children,
  className,
  ...props
}: ComponentPropsWithRef<"p">) {
  if (!children) return null;
  return (
    <p
      role="alert"
      {...props}
      className={["ui-field-error", className].filter(Boolean).join(" ")}
    >
      {children}
    </p>
  );
}
