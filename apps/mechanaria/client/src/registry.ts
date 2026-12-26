import type { Registry } from "mechanaria-engine-core/contract";
import { reelSet } from "mechanaria-reel-set-frontend";
import { reels } from "mechanaria-reels-frontend";
import { symbols } from "mechanaria-symbols-frontend";

/** Every module and group library of the client. A document links only to these. */
export const registry: Registry = [reels, symbols, reelSet];
