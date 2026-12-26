import type { Json, ValueType } from "mechanaria-engine-core/contract";
import { withChildren, type Scenes } from "./context.ts";
import { element } from "./element.ts";

/** A place to fill in one value of a trigger, or of the model. */
export interface Field {
  readonly name: string;
  readonly label: HTMLLabelElement;
  /** Undefined when it was left empty. */
  get(): Json | undefined;
  set(value: Json): void;
}

export function createField(
  name: string,
  type: ValueType,
  optional: boolean,
  scenes: Scenes,
): Field {
  const { control, get, set } = createControl(type, scenes);
  if (control.type !== "checkbox") control.required = !optional;
  return {
    name,
    label: element("label", {}, name, control),
    get,
    set,
  };
}

function createControl(type: ValueType, scenes: Scenes) {
  switch (type) {
    case "boolean": {
      const control = element("input", { type: "checkbox" });
      return {
        control,
        get: () => control.checked,
        set: (value: Json) => (control.checked = value === true),
      };
    }
    case "scene":
      return choices(Object.keys(scenes).map((id) => [id, id]));
    case "element":
      return choices(
        Object.entries(scenes).flatMap(([scene, { elements }]) =>
          elements
            .flatMap(withChildren)
            .map(({ id }): [string, Json] => [
              Object.keys(scenes).length > 1 ? `${scene}: ${id}` : id,
              { scene, element: id },
            ]),
        ),
      );
    case "number":
      return text(element("input", { type: "number", step: "any" }), Number);
    case "data":
      return text(
        element("textarea", { rows: 1 }),
        (value) => JSON.parse(value) as Json,
        JSON.stringify,
      );
    case "text":
    case "money":
    case "sound":
      return text(element("input", { type: "text" }), (value) => value);
  }
}

function text(
  control: HTMLInputElement | HTMLTextAreaElement,
  read: (value: string) => Json,
  show: (value: Json) => string = String,
) {
  // The form is not sent while a value cannot be read.
  control.addEventListener("input", () => {
    let problem = "";
    try {
      if (control.value !== "") read(control.value);
    } catch (error) {
      problem = String(error);
    }
    control.setCustomValidity(problem);
  });
  return {
    control,
    get: () => (control.value === "" ? undefined : read(control.value)),
    set: (value: Json) => (control.value = show(value)),
  };
}

function choices(options: readonly (readonly [string, Json])[]) {
  const control = element(
    "select",
    {},
    ...options.map(([title]) => element("option", {}, title)),
  );
  return {
    control,
    get: () => options[control.selectedIndex]?.[1],
    set: (value: Json) =>
      (control.selectedIndex = options.findIndex(
        ([, option]) => JSON.stringify(option) === JSON.stringify(value),
      )),
  };
}
