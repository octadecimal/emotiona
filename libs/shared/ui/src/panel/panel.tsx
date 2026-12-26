import type { ComponentPropsWithRef } from "react";

export type PanelPart = "panel" | "header" | "body" | "footer";

/** The class names of a panel or one of its parts, for another element. */
export function panelClassName({
  part = "panel",
  className,
}: {
  readonly part?: PanelPart | undefined;
  readonly className?: string | undefined;
} = {}): string {
  return [part === "panel" ? "ui-panel" : `ui-panel-${part}`, className]
    .filter(Boolean)
    .join(" ");
}

export function Panel({
  className,
  ...props
}: ComponentPropsWithRef<"section">) {
  return <section {...props} className={panelClassName({ className })} />;
}

export function PanelHeader({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div {...props} className={panelClassName({ part: "header", className })} />
  );
}

export function PanelBody({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div {...props} className={panelClassName({ part: "body", className })} />
  );
}

export function PanelFooter({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div {...props} className={panelClassName({ part: "footer", className })} />
  );
}
