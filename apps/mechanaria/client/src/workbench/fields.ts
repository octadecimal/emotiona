import type { Json, ValueType } from "mechanaria-engine-core/contract";
import { element } from "./element.ts";
import { withChildren, type Scenes } from "./library-game.ts";

/** A place to fill in one value of a trigger, or of the model. */
export interface Field {
  readonly name: string;
  readonly label: HTMLLabelElement;
  /** Undefined when it was left empty. */
  get(): Json | undefined;
  set(value: Json): void;
}

/** For a value of this type, or for one of these texts. */
export function createField(
  name: string,
  type: ValueType | readonly string[],
  optional: boolean,
  scenes: Scenes,
  about = "",
): Field {
  const { control, get, set } = createControl(type, optional, scenes);
  control.title = about;
  // Not with the text of every option, as the label around it would say.
  control.ariaLabel = name;
  if (control.type !== "checkbox") control.required = !optional;
  return {
    name,
    label: element("label", {}, name, control),
    get,
    set,
  };
}

function createControl(
  type: ValueType | readonly string[],
  optional: boolean,
  scenes: Scenes,
) {
  const choose = (options: readonly Option[]) =>
    choices(optional ? [["", undefined], ...options] : options);
  if (typeof type !== "string") return choose(type.map((one) => [one, one]));
  switch (type) {
    case "boolean": {
      // A box that is not checked would say no.
      if (optional)
        return choose([
          ["yes", true],
          ["no", false],
        ]);
      const control = element("input", { type: "checkbox" });
      return {
        control,
        get: () => control.checked,
        set: (value: Json) => (control.checked = value === true),
      };
    }
    case "scene":
      return choose(Object.keys(scenes).map((id) => [id, id]));
    case "element":
      return choose(
        Object.entries(scenes).flatMap(([scene, { elements }]) =>
          elements
            .flatMap(withChildren)
            .map(({ id }): Option => [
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

type Option = readonly [title: string, value: Json | undefined];

function choices(options: readonly Option[]) {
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
