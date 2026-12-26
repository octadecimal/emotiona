import type { ComponentPropsWithRef } from "react";

export type ButtonVariant = "quiet" | "primary" | "secondary" | "danger";
export type ButtonSize = "default" | "small";

export interface ButtonStyle {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
  /** Use the control height as a minimum and allow the label to wrap. */
  readonly wrap?: boolean | undefined;
}

export interface ButtonClassOptions extends ButtonStyle {
  readonly icon?: boolean | undefined;
  readonly className?: string | undefined;
}

/** The class names of a button, for an element that is not one, such as a link. */
export function buttonClassName({
  variant = "quiet",
  size = "default",
  wrap = false,
  icon = false,
  className,
}: ButtonClassOptions = {}): string {
  return [
    "button",
    variant === "quiet" ? undefined : `button-${variant}`,
    size === "small" ? "button-small" : undefined,
    icon ? "button-icon" : undefined,
    wrap ? "button-wrap" : undefined,
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

export type ButtonProps = ComponentPropsWithRef<"button"> & ButtonStyle;

export function Button({
  variant,
  size,
  wrap,
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={buttonClassName({ variant, size, wrap, className })}
    />
  );
}

export type IconButtonProps = Omit<ButtonProps, "aria-label"> & {
  /** What the button does, read in place of its icon. */
  readonly label: string;
};

export function IconButton({
  label,
  variant,
  size,
  wrap,
  className,
  ...props
}: IconButtonProps) {
  return (
    <button
      {...props}
      aria-label={label}
      className={buttonClassName({
        variant,
        size,
        wrap,
        className,
        icon: true,
      })}
    />
  );
}
