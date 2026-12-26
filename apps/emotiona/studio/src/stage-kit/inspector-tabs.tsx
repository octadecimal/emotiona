import { Tabs, type TabsProps } from "@slotbench/ui/tabs";

export function InspectorTabs<T extends string>({
  className,
  ...props
}: Omit<TabsProps<T>, "appearance">) {
  return (
    <Tabs
      {...props}
      appearance="underline"
      className={["studio-inspector-subtabs", className]
        .filter(Boolean)
        .join(" ")}
    />
  );
}
