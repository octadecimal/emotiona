import { IconButton } from "@slotbench/ui/button";
import { TabPanel, Tabs } from "@slotbench/ui/tabs";
import type { Choice } from "@slotbench/ui/tabs";
import { useId } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Icon } from "../icon/index.ts";

export type DockMode = "normal" | "hidden" | "maximized";

export interface DockProps<T extends string> extends Omit<
  ComponentPropsWithRef<"section">,
  "children" | "aria-label" | "aria-labelledby"
> {
  readonly label: string;
  readonly tabs: readonly (Choice<T> & { readonly content: ReactNode })[];
  readonly active: T;
  readonly onTab: (tab: T) => void;
  readonly mode: DockMode;
  readonly onMode: (mode: DockMode) => void;
}

export function Dock<T extends string>({
  label,
  tabs,
  active,
  onTab,
  mode,
  onMode,
  className,
  ...props
}: DockProps<T>) {
  const id = useId();
  const hidden = mode === "hidden";
  const maximized = mode === "maximized";
  const maximizeLabel = maximized ? "Restore" : "Use the whole centre";
  const hideLabel = hidden ? "Show the dock" : "Hide the dock";
  return (
    <section
      aria-label={label}
      {...props}
      className={["ui-editor-dock", className].filter(Boolean).join(" ")}
      data-mode={mode}
    >
      <div className="ui-dock-header">
        <Tabs
          ariaLabel={label}
          appearance="underline"
          tabsId={id}
          options={tabs}
          value={active}
          onChange={(tab) => {
            onTab(tab);
            if (hidden) onMode("normal");
          }}
        />
        <div className="ui-dock-tools">
          <IconButton
            type="button"
            size="small"
            label={maximizeLabel}
            title={maximizeLabel}
            aria-pressed={maximized}
            onClick={() => onMode(maximized ? "normal" : "maximized")}
          >
            <Icon name="max" />
          </IconButton>
          <IconButton
            type="button"
            size="small"
            label={hideLabel}
            title={hideLabel}
            aria-pressed={hidden}
            onClick={() => onMode(hidden ? "normal" : "hidden")}
          >
            <Icon name={hidden ? "up" : "down"} />
          </IconButton>
        </div>
      </div>
      {tabs.map(({ value, content }) => (
        <TabPanel
          key={value}
          tabsId={id}
          name={value}
          active={!hidden && active === value}
          className="ui-scroll-thin"
        >
          {content}
        </TabPanel>
      ))}
    </section>
  );
}
