import {
  published,
  type Data,
  type Json,
  type ModuleLibrary,
  type Offer,
  type Registry,
  type Running,
  type RunningSystem,
} from "mechanaria-engine-core/contract";
import { element } from "./element.ts";
import { createModel, moduleContext, type Scenes } from "./context.ts";
import { createField, type Field } from "./fields.ts";

export interface WorkbenchOptions {
  /** Has a `main` for the cards and an element with the role `log`. */
  readonly page: Document;
  readonly systems: readonly RunningSystem<unknown>[];
  readonly registry: Registry;
  readonly scenes: Scenes;
}

/** Shows a card for every system and library, made from its descriptor alone. */
export function showWorkbench(options: WorkbenchOptions) {
  const { page, systems, registry, scenes } = options;
  const main = page.querySelector("main");
  const log = page.querySelector("[role=log]");
  if (!main || !log) throw new Error("The page has no place for a workbench.");

  const note = (from: string, what: string, data: Data = {}) => {
    const carried = Object.keys(data).length ? ` ${JSON.stringify(data)}` : "";
    log.prepend(element("div", {}, `${from} ${what}${carried}`));
  };

  /** The triggers of anything that runs, with its events in the log. */
  const controls = (name: string, offer: Offer, running: Running) => {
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
    const snap = element("button", { type: "button" }, "Snap");
    snap.addEventListener("click", () => {
      running.snap();
      note(name, "snapped");
    });
    return [...triggers, snap];
  };

  for (const { contract, running } of systems) {
    const { descriptor } = contract;
    main.append(
      card(
        descriptor.name,
        descriptor.about,
        controls(descriptor.name, descriptor, running),
      ),
    );
  }

  const modules = registry.filter(
    (library): library is ModuleLibrary => "descriptor" in library,
  );
  const model = createModel(modules.map(({ descriptor }) => descriptor));
  if (model.fields().length > 0) {
    main.append(
      card(
        "model",
        "What the modules read. Values are JSON.",
        model.fields().map((name) => {
          const field = createField(name, "data", false, scenes);
          field.set(model.read(name));
          return form(`Set ${name}`, undefined, [field], () => {
            model.write(name, field.get() ?? null);
          });
        }),
      ),
    );
  }

  for (const library of registry) {
    const { title, about } = published(library);
    if ("group" in library) {
      const { children } = library.group;
      main.append(
        card(title, about, [
          element("p", {}, `A group of ${Object.keys(children).join(", ")}.`),
        ]),
      );
      continue;
    }
    const { descriptor } = library;
    try {
      const running = library.create(
        moduleContext(descriptor, model, systems, scenes),
      );
      main.append(card(title, about, controls(title, descriptor, running)));
    } catch (error) {
      main.append(
        card(title, about, [
          element("p", { role: "alert" }, `It cannot run. ${messageOf(error)}`),
        ]),
      );
    }
  }
}

function card(title: string, about: string, content: readonly Node[]) {
  return element(
    "article",
    { ariaLabel: title },
    element("h2", {}, title),
    element("p", {}, about),
    ...content,
  );
}

function form(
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

/** An optional value that was left empty is not passed. */
function valuesOf(fields: readonly Field[]): Data {
  return Object.fromEntries(
    fields.flatMap((field): [string, Json][] => {
      const value = field.get();
      return value === undefined ? [] : [[field.name, value]];
    }),
  );
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
