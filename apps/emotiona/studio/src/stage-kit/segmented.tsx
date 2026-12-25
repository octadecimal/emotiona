import type { KeyboardEvent, ReactNode } from "react";

export interface SegmentOption<T extends string | number> {
  readonly value: T;
  readonly label: ReactNode;
  readonly disabled?: boolean;
  readonly tourTarget?: string | undefined;
  readonly title?: string | undefined;
}

interface SegmentsProps<T extends string | number> {
  readonly ariaLabel: string;
  readonly value: T;
  readonly options: readonly SegmentOption<T>[];
  readonly onChange: (next: T) => void;
  readonly className?: string | undefined;
  readonly tourTarget?: string | undefined;
}

function Segments<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
  className,
  tourTarget,
  tabsId,
  appearance = "ui-segmented",
}: SegmentsProps<T> & { tabsId?: string; appearance?: string }) {
  const enabled = options.filter((option) => !option.disabled);
  const tabStop =
    enabled.find((option) => option.value === value) ?? enabled[0];

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: T) {
    const index = enabled.findIndex((option) => option.value === current);
    if (index < 0) return;
    let next: SegmentOption<T> | undefined;
    switch (event.key) {
      case "Home":
        next = enabled[0];
        break;
      case "End":
        next = enabled.at(-1);
        break;
      case "ArrowDown":
      case "ArrowUp":
        if (tabsId) return;
        next =
          enabled[
            (index + (event.key === "ArrowDown" ? 1 : -1) + enabled.length) %
              enabled.length
          ];
        break;
      case "ArrowLeft":
      case "ArrowRight":
        next =
          enabled[
            (index + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) %
              enabled.length
          ];
        break;
      default:
        return;
    }
    event.preventDefault();
    if (!next || next.value === current) return;
    const group = event.currentTarget.parentElement;
    const button =
      group?.querySelectorAll<HTMLButtonElement>("button:enabled")[
        enabled.indexOf(next)
      ];
    button?.focus();
    onChange(next.value);
  }

  return (
    <div
      role={tabsId ? "tablist" : "radiogroup"}
      aria-label={ariaLabel}
      className={className ? `${appearance} ${className}` : appearance}
      data-tour={tourTarget}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            data-tour={option.tourTarget}
            title={option.title}
            {...(tabsId
              ? {
                  role: "tab",
                  id: `${tabsId}-tab-${option.value}`,
                  "aria-controls": `${tabsId}-panel-${option.value}`,
                  "aria-selected": selected,
                }
              : { role: "radio", "aria-checked": selected })}
            disabled={option.disabled}
            tabIndex={option === tabStop ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SegmentedRadioGroup<T extends string | number>(
  props: SegmentsProps<T>,
) {
  return <Segments {...props} />;
}

export function SegmentedTabs<T extends string>(
  props: SegmentsProps<T> & { tabsId: string },
) {
  return <Segments {...props} />;
}

export function InspectorTabs<T extends string>(
  props: SegmentsProps<T> & { tabsId: string },
) {
  return <Segments {...props} appearance="studio-inspector-subtabs" />;
}

export function SegmentedPanel({
  tabsId,
  name,
  active,
  children,
}: {
  tabsId: string;
  name: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={`${tabsId}-panel-${name}`}
      role="tabpanel"
      aria-labelledby={`${tabsId}-tab-${name}`}
      hidden={!active}
      inert={!active}
      tabIndex={0}
    >
      {children}
    </div>
  );
}
