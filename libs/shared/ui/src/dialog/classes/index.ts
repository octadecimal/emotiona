const dialogClasses = {
  surface: "ui-dialog",
  sheet: "ui-dialog ui-dialog-sheet",
  backdrop: "ui-scrim",
  modalBackdrop: "ui-scrim ui-confirm-scrim",
  title: "ui-heading ui-dialog-title",
  description: "ui-dialog-description",
} as const;

export function dialogClassName({
  part,
  className,
}: {
  readonly part: keyof typeof dialogClasses;
  readonly className?: string | undefined;
}): string {
  return [dialogClasses[part], className].filter(Boolean).join(" ");
}

export function dialogActionsClassName(className?: string): string {
  return ["ui-dialog-actions", className].filter(Boolean).join(" ");
}
