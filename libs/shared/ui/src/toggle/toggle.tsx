import type { ComponentPropsWithRef, MouseEvent } from "react";

/** The class names of a switch, for an element that is not a Toggle. */
export function toggleClassName(className?: string): string {
  return ["ui-toggle", className].filter(Boolean).join(" ");
}

export type ToggleProps = Omit<
  ComponentPropsWithRef<"button">,
  "aria-checked" | "children" | "role" | "type"
> & {
  readonly checked: boolean;
  /** Not called when `onClick` prevents the event's default. */
  readonly onCheckedChange?: ((next: boolean) => void) | undefined;
};

/** A switch. Name it with `aria-label` or `aria-labelledby`. */
export function Toggle({
  checked,
  onCheckedChange,
  onClick,
  className,
  ...props
}: ToggleProps) {
  function click(event: MouseEvent<HTMLButtonElement>) {
    onClick?.(event);
    if (!event.defaultPrevented) onCheckedChange?.(!checked);
  }
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      className={toggleClassName(className)}
      onClick={click}
    />
  );
}
