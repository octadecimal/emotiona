import type {
  Data,
  Json,
  Offer,
  Running,
} from "mechanaria-engine-core/contract";
import { element } from "./element.ts";
import { createField, type Field } from "./fields.ts";
import type { Scenes } from "./library-game.ts";

/** Adds a line to the event log. */
export type Note = (from: string, what: string, data?: Data) => void;

export function card(title: string, about: string, content: readonly Node[]) {
  return element(
    "article",
    { ariaLabel: title },
    element("h2", {}, title),
    element("p", {}, about),
    ...content,
  );
}

export function form(
  title: string,
  about: string | undefined,
  fields: readonly Field[],
  submit: () => void,
) {
  const made = element(
    "form",
    { ariaLabel: title },
    ...fields.map(({ label }) => label),
    element("button", { title: about ?? "" }, title),
  );
  made.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  return made;
}

export function button(title: string, press: () => void) {
  const made = element("button", { type: "button" }, title);
  made.addEventListener("click", press);
  return made;
}

/** The triggers of anything that runs and a snap, with its events in the log. */
export function controls(
  name: string,
  offer: Offer,
  running: Running,
  scenes: Scenes,
  note: Note,
  snap = () => running.snap(),
): HTMLElement[] {
  running.listen((event, data) => note(name, event, data));
  const triggers = Object.entries(offer.triggers).map(([trigger, about]) => {
    const fields = Object.entries(about.with).map(
      ([parameter, { type, optional }]) =>
        createField(parameter, type, optional, scenes),
    );
    return form(trigger, about.about, fields, () => {
      running.call(trigger, valuesOf(fields)).catch((error: unknown) => {
        note(name, `${trigger} failed: ${messageOf(error)}`);
      });
    });
  });
  return [
    ...triggers,
    button("Snap", () => {
      snap();
      note(name, "snapped");
    }),
  ];
}

/** A value that was left empty is not there. */
export function valuesOf(fields: readonly Field[]): Record<string, Json> {
  return Object.fromEntries(
    fields.flatMap((field): [string, Json][] => {
      const value = field.get();
      return value === undefined ? [] : [[field.name, value]];
    }),
  );
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
