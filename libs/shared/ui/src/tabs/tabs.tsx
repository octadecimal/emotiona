import type { ComponentPropsWithRef } from "react";
import { Choices, type ChoicesProps } from "../segmented/choices.tsx";
import { segmentedClassName } from "../segmented/segmented.tsx";

export type { Choice, ChoiceAttributes } from "../segmented/choices.tsx";

export type TabsAppearance = "segmented" | "underline";

export interface TabsClassOptions {
  readonly appearance?: TabsAppearance | undefined;
  readonly className?: string | undefined;
}

/** The class names of a tab list, for a list built another way. */
export function tabsClassName({
  appearance = "segmented",
  className,
}: TabsClassOptions = {}): string {
  if (appearance === "segmented") return segmentedClassName(className);
  return ["ui-tabs", className].filter(Boolean).join(" ");
}

export type TabsProps<T extends string> = ChoicesProps<T> & {
  /** Ties each tab to the `TabPanel` with the same id and value. */
  readonly tabsId: string;
  readonly appearance?: TabsAppearance | undefined;
};

export function Tabs<T extends string>({
  appearance,
  className,
  ...props
}: TabsProps<T>) {
  return (
    <Choices {...props} className={tabsClassName({ appearance, className })} />
  );
}

export type TabPanelProps = Omit<
  ComponentPropsWithRef<"div">,
  "aria-labelledby" | "hidden" | "id" | "inert" | "role"
> & {
  readonly tabsId: string;
  readonly name: string;
  readonly active: boolean;
};

/** One tab's content, which stays mounted while another tab shows. */
export function TabPanel({ tabsId, name, active, ...props }: TabPanelProps) {
  return (
    <div
      tabIndex={0}
      {...props}
      id={`${tabsId}-panel-${name}`}
      role="tabpanel"
      aria-labelledby={`${tabsId}-tab-${name}`}
      hidden={!active}
      inert={!active}
    />
  );
}
