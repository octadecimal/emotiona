import type { ComponentPropsWithRef } from "react";

/** The class names of a field, for an element that is not one of these parts. */
export function fieldClassName(className?: string): string {
  return ["ui-field", className].filter(Boolean).join(" ");
}

/** A text-like or number input. */
export function Field({ className, ...props }: ComponentPropsWithRef<"input">) {
  return <input {...props} className={fieldClassName(className)} />;
}

export function SelectField({
  className,
  ...props
}: ComponentPropsWithRef<"select">) {
  return <select {...props} className={fieldClassName(className)} />;
}

export function TextAreaField({
  className,
  ...props
}: ComponentPropsWithRef<"textarea">) {
  return <textarea {...props} className={fieldClassName(className)} />;
}
