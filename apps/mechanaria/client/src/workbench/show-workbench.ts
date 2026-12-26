import { controls, card, type Note } from "./cards.ts";
import { element } from "./element.ts";
import {
  libraryCard,
  librariesToShow,
  type LibraryCardOptions,
} from "./library-card.ts";

/** The page has a `main` for the cards and an element with the role `log`. */
export type WorkbenchOptions = Omit<LibraryCardOptions, "note">;

/**
 * Shows a card for every system and library, made from its descriptor alone. Returns how
 * to add a line to its log.
 */
export function showWorkbench(options: WorkbenchOptions): Note {
  const { page, systems, scenes } = options;
  const main = page.querySelector("main");
  const log = page.querySelector("[role=log]");
  if (!main || !log) throw new Error("The page has no place for a workbench.");

  const note: Note = (from, what, data = {}) => {
    const carried = Object.keys(data).length ? ` ${JSON.stringify(data)}` : "";
    log.prepend(element("div", {}, `${from} ${what}${carried}`));
  };
  for (const { contract, running } of systems) {
    const { descriptor } = contract;
    const { name, about } = descriptor;
    main.append(
      card(name, about, controls(name, descriptor, running, scenes, note)),
    );
  }
  const all = { ...options, note };
  for (const library of librariesToShow(all)) {
    main.append(libraryCard(library, all));
  }
  return note;
}
