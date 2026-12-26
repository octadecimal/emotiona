import { button } from "mechanaria-button-frontend";
import type { Registry } from "mechanaria-engine-core/contract";
import { hud } from "mechanaria-hud-frontend";
import { label } from "mechanaria-label-frontend";

/** Every module and group library of the client. A document links only to these. */
export const registry: Registry = [button, label, hud];
