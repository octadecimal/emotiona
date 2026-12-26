import { formatMoney } from "mechanaria-studio-editing/core";
import { Chip } from "@slotbench/ui/chip";
import { Field, SelectField } from "@slotbench/ui/field";
import { Toggle } from "@slotbench/ui/toggle";
import type {
  ModuleNode,
  SettingRow,
} from "mechanaria-studio-editing/document";
import type { Studio } from "mechanaria-studio-editing/studio";
import { PropertyRow, Section } from "mechanaria-studio-parts/inspector";
import { useReadable } from "mechanaria-studio-parts/use-readable";
import { useEffect, useId, useRef, useState } from "react";

export function moneyLabel(studio: Studio, value: string): string {
  const session = studio.rounds[0]?.session;
  return (
    (session && /^\d+$/.test(value) && formatMoney(value, session)) ||
    "minor units"
  );
}

function decimalPlaces(value: number): number {
  const [coefficient = "", exponent = "0"] = String(value).split("e");
  return Math.max(
    0,
    (coefficient.split(".")[1]?.length ?? 0) - Number(exponent),
  );
}

export function Settings({
  studio,
  node,
  title,
}: {
  readonly studio: Studio;
  readonly node: ModuleNode;
  readonly title: string;
}) {
  if (!node.settings.length) return null;
  return (
    <Section
      title={title}
      aside={node.inside && <Chip>read-only, linked</Chip>}
    >
      {node.settings.map((row) => (
        <SettingField key={row.name} studio={studio} row={row} />
      ))}
    </Section>
  );
}

function SettingField({
  studio,
  row,
}: {
  readonly studio: Studio;
  readonly row: SettingRow;
}) {
  const { at, setting, value, changed, standard } = row;
  const { game, reading } = useReadable(studio.document);
  const field = useRef<
    HTMLInputElement | HTMLSelectElement | HTMLButtonElement
  >(null);
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [previous, setPrevious] = useState(value);
  if (previous !== value) {
    setPrevious(value);
    if (!editing) {
      setDraft(undefined);
      setError(undefined);
    }
  }
  const gesture = useRef<{ key: string; id: string }>(null);
  const sequence = useRef(0);
  const shown = draft ?? String(value);
  const number = setting.type === "number";
  const money =
    setting.type === "money" ? moneyLabel(studio, shown) : undefined;
  const unit = money ?? (number ? setting.unit : undefined);
  useEffect(() => {
    const input = field.current;
    if (!number || !input) return;
    const end = () => {
      if (gesture.current?.key === "pointer") gesture.current = null;
    };
    const onWheel = (event: Event) => {
      if (input.ownerDocument.activeElement === input) event.preventDefault();
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      input.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [number]);
  const commit = (next: SettingRow["value"], group?: string) => {
    if (!at) return;
    const problems = studio.document.run(
      { command: "set-setting", at, value: next },
      group,
    );
    setError(
      problems.length
        ? problems.map(({ message }) => message).join(" ")
        : undefined,
    );
    setDraft(
      problems.length && typeof next !== "boolean" ? String(next) : undefined,
    );
  };
  const apply = (text: string, badInput: boolean) => {
    if (
      number &&
      (badInput || !text.trim() || !Number.isFinite(Number(text)))
    ) {
      setError("Enter a number.");
      return;
    }
    commit(number ? Number(text) : text);
  };
  const props = {
    id,
    "aria-label": setting.title,
    "aria-invalid": error ? true : undefined,
    "aria-describedby":
      [
        error && id + "-error",
        money && id + "-money",
        (changed ||
          setting.about ||
          (number &&
            (setting.min !== undefined || setting.max !== undefined))) &&
          id + "-details",
      ]
        .filter(Boolean)
        .join(" ") || undefined,
    disabled: !at,
  };
  const options =
    setting.type === "choice"
      ? setting.options
      : setting.type === "word"
        ? [...new Set(Object.values(game.text).flatMap(Object.keys))]
        : setting.type === "field"
          ? Object.entries(reading.fields)
              .filter(
                ([, field]) =>
                  setting.of === "data" || setting.of === field.type,
              )
              .map(([name]) => name)
          : undefined;
  return (
    <>
      <PropertyRow
        label={setting.title}
        htmlFor={id}
        changed={changed}
        {...(unit && { unit })}
        {...(error && { error })}
        {...(at && {
          onRevert: () => {
            const problems = studio.document.run({
              command: "clear-setting",
              at,
            });
            if (problems.length) {
              setError(problems.map(({ message }) => message).join(" "));
            } else {
              setDraft(undefined);
              setError(undefined);
              field.current?.focus();
            }
          },
        })}
      >
        {setting.type === "boolean" ? (
          <Toggle
            {...props}
            ref={(element) => {
              field.current = element;
            }}
            checked={value === true}
            onCheckedChange={commit}
          />
        ) : options ? (
          <SelectField
            {...props}
            ref={(element) => {
              field.current = element;
            }}
            value={shown}
            onChange={(event) => commit(event.currentTarget.value)}
          >
            {!options.includes(shown) && <option value={shown}>{shown}</option>}
            {options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SelectField>
        ) : (
          <Field
            {...props}
            ref={(element) => {
              field.current = element;
            }}
            type={number ? "number" : "text"}
            inputMode={setting.type === "money" ? "numeric" : undefined}
            min={number ? setting.min : undefined}
            max={number ? setting.max : undefined}
            step={number ? "any" : undefined}
            value={shown}
            data-studio-draft={draft === undefined ? undefined : ""}
            onChange={(event) => {
              const { value: entered, validity } = event.currentTarget;
              if (
                number &&
                gesture.current?.key === "pointer" &&
                entered &&
                !validity.badInput
              ) {
                commit(Number(entered), gesture.current.id);
                return;
              }
              setDraft(
                entered === String(value) && !validity.badInput
                  ? undefined
                  : entered,
              );
              setError(undefined);
            }}
            onFocus={() => setEditing(true)}
            onPointerDown={(event) => {
              if (number && event.button === 0)
                gesture.current = {
                  key: "pointer",
                  id: `${id}-${++sequence.current}`,
                };
            }}
            onBlur={(event) => {
              setEditing(false);
              gesture.current = null;
              if (draft !== undefined && !error)
                apply(
                  event.currentTarget.value,
                  event.currentTarget.validity.badInput,
                );
            }}
            onKeyUp={(event) => {
              if (gesture.current?.key === event.key) gesture.current = null;
            }}
            onKeyDown={(event) => {
              if (
                draft !== undefined &&
                (event.ctrlKey || event.metaKey) &&
                event.key.toLowerCase() === "z"
              ) {
                event.stopPropagation();
              }
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && draft !== undefined) {
                event.preventDefault();
                setDraft(undefined);
                setError(undefined);
              } else if (event.key === "Enter" && draft !== undefined) {
                event.preventDefault();
                apply(
                  event.currentTarget.value,
                  event.currentTarget.validity.badInput,
                );
              } else if (
                number &&
                (event.key === "ArrowUp" || event.key === "ArrowDown")
              ) {
                event.preventDefault();
                if (
                  !gesture.current ||
                  gesture.current.key !== event.key ||
                  !event.repeat
                ) {
                  gesture.current = {
                    key: event.key,
                    id: `${id}-${++sequence.current}`,
                  };
                }
                const from =
                  shown.trim() && Number.isFinite(Number(shown))
                    ? Number(shown)
                    : Number(value);
                const step = event.key === "ArrowUp" ? 1 : -1;
                const limited = Math.min(
                  setting.max ?? Infinity,
                  Math.max(
                    setting.min ?? -Infinity,
                    Number(
                      (from + step).toFixed(
                        Math.min(
                          100,
                          Math.max(decimalPlaces(from), decimalPlaces(step)),
                        ),
                      ),
                    ),
                  ),
                );
                if (limited !== from || draft !== undefined)
                  commit(limited, gesture.current.id);
              }
            }}
          />
        )}
      </PropertyRow>
      {money && (
        <span id={id + "-money"} hidden>
          {money}
        </span>
      )}
      {props["aria-describedby"]?.includes(id + "-details") && (
        <span id={id + "-details"} hidden>
          {changed &&
            `Changed. Default is ${String(standard)}${number && setting.unit ? ` ${setting.unit}` : ""}. `}
          {setting.about}
          {number && setting.min !== undefined && ` Minimum ${setting.min}.`}
          {number && setting.max !== undefined && ` Maximum ${setting.max}.`}
        </span>
      )}
    </>
  );
}
