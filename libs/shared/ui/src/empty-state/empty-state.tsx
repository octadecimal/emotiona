import type { ComponentPropsWithRef, ReactNode } from "react";

export function emptyStateClassName(className?: string): string {
  return className ? `ui-empty ${className}` : "ui-empty";
}

export function EmptyState({
  title,
  description,
  icon,
  actions,
  align = "center",
  className,
  ...props
}: Omit<ComponentPropsWithRef<"div">, "title"> & {
  readonly title: ReactNode;
  readonly description?: ReactNode | undefined;
  readonly icon?: ReactNode | undefined;
  readonly actions?: ReactNode | undefined;
  readonly align?: "center" | "start" | undefined;
}) {
  return (
    <div
      {...props}
      className={emptyStateClassName(className)}
      data-align={align === "start" ? "start" : undefined}
    >
      {icon && (
        <div className="ui-tile ui-empty-tile" aria-hidden="true">
          {icon}
        </div>
      )}
      <p className="ui-heading ui-empty-title">{title}</p>
      {description && <p className="ui-empty-copy">{description}</p>}
      {actions && <div className="ui-empty-actions">{actions}</div>}
    </div>
  );
}
