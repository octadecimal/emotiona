/* The row of choices behind Segmented and Tabs, with their arrow keys. */
import type {
  ButtonHTMLAttributes,
  ComponentPropsWithRef,
  KeyboardEvent,
  ReactNode,
} from "react";

/** Extra attributes for one choice's button. The part owns the others. */
export type ChoiceAttributes = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  | "aria-checked"
  | "aria-controls"
  | "aria-selected"
  | "children"
  | "disabled"
  | "id"
  | "onClick"
  | "onKeyDown"
  | "role"
  | "tabIndex"
  | "type"
> & { readonly [name: `data-${string}`]: string | undefined };

export interface Choice<T extends string | number> {
  readonly value: T;
  readonly label: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly attributes?: ChoiceAttributes | undefined;
}

export type ChoicesProps<T extends string | number> = Omit<
  ComponentPropsWithRef<"div">,
  "aria-label" | "children" | "onChange" | "role"
> & {
  readonly ariaLabel: string;
  readonly value: T;
  readonly options: readonly Choice<T>[];
  readonly onChange: (next: T) => void;
};

export function Choices<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
  tabsId,
  ...props
}: ChoicesProps<T> & { readonly tabsId?: string | undefined }) {
  const enabled = options.filter((option) => !option.disabled);
  const tabStop =
    enabled.find((option) => option.value === value) ?? enabled[0];

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: T) {
    const index = enabled.findIndex((option) => option.value === current);
    if (index < 0) return;
    const step = (by: number) =>
      enabled[(index + by + enabled.length) % enabled.length];
    let next: Choice<T> | undefined;
    switch (event.key) {
      case "Home":
        next = enabled[0];
        break;
      case "End":
        next = enabled.at(-1);
        break;
      case "ArrowDown":
      case "ArrowUp":
        // A tab list is a row, so these keys keep scrolling the page.
        if (tabsId !== undefined) return;
        next = step(event.key === "ArrowDown" ? 1 : -1);
        break;
      case "ArrowLeft":
      case "ArrowRight":
        next = step(event.key === "ArrowRight" ? 1 : -1);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (!next || next.value === current) return;
    const buttons =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
        "button:enabled",
      );
    buttons?.[enabled.indexOf(next)]?.focus();
    onChange(next.value);
  }

  return (
    <div
      {...props}
      role={tabsId === undefined ? "radiogroup" : "tablist"}
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            {...option.attributes}
            key={option.value}
            type="button"
            {...(tabsId === undefined
              ? { role: "radio", "aria-checked": selected }
              : {
                  role: "tab",
                  id: `${tabsId}-tab-${option.value}`,
                  "aria-controls": `${tabsId}-panel-${option.value}`,
                  "aria-selected": selected,
                })}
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
