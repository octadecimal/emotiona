import type { Registry } from "mechanaria-engine-core/contract";
import { counter } from "mechanaria-counter-frontend";
import { winHighlight } from "mechanaria-win-highlight-frontend";
import { winPresentation } from "mechanaria-win-presentation-frontend";

/** Every module and group library of the client. A document links only to these. */
export const registry: Registry = [winHighlight, counter, winPresentation];
