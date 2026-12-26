export function menuKeyClassName(className?: string): string {
  return ["ui-key", className].filter(Boolean).join(" ");
}
