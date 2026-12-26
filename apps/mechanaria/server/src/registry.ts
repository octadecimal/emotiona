import type { Registry } from "mechanaria-engine-core/contract";
import { roundStore } from "mechanaria-round-store-backend";
import { wallet } from "mechanaria-wallet-backend";

/** Every module and group library of the server. A document links only to these. */
export const registry: Registry = [wallet, roundStore];
