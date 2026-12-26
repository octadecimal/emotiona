import { Choices, type ChoicesProps } from "./choices.tsx";

export type { Choice, ChoiceAttributes } from "./choices.tsx";

/** The class names of a segmented control, for a group built another way. */
export function segmentedClassName(className?: string): string {
  return ["ui-segmented", className].filter(Boolean).join(" ");
}

export type SegmentedProps<T extends string | number> = ChoicesProps<T>;

/** A radio group that chooses one value. */
export function Segmented<T extends string | number>({
  className,
  ...props
}: SegmentedProps<T>) {
  return <Choices {...props} className={segmentedClassName(className)} />;
}
