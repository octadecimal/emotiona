import type { ComponentPropsWithRef } from "react";

export type ChipVariant =
  "neutral" | "good" | "attention" | "danger" | "outline";

export interface ChipClassOptions {
  readonly variant?: ChipVariant | undefined;
  readonly className?: string | undefined;
}

/** The class names of a chip, for an element such as a button that presses. */
export function chipClassName({
  variant = "neutral",
  className,
}: ChipClassOptions = {}): string {
  return [
    "ui-chip",
    variant === "neutral" ? undefined : `ui-chip-${variant}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export type ChipProps = ComponentPropsWithRef<"span"> & {
  readonly variant?: ChipVariant | undefined;
};

export function Chip({ variant, className, ...props }: ChipProps) {
  return <span {...props} className={chipClassName({ variant, className })} />;
}

export type DotProps = Omit<ComponentPropsWithRef<"span">, "children"> & {
  /** Pulses, unless the system asks for less motion. */
  readonly live?: boolean | undefined;
};

export function dotClassName(live = false, className?: string): string {
  return ["ui-dot", live ? "ui-dot-live" : undefined, className]
    .filter(Boolean)
    .join(" ");
}

/** A mark in the color of the text around it. It says nothing on its own. */
export function Dot({ live = false, className, ...props }: DotProps) {
  return (
    <span
      aria-hidden="true"
      {...props}
      className={dotClassName(live, className)}
    />
  );
}
