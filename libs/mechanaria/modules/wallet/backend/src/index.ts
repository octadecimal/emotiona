import { defineModule } from "mechanaria-engine-core/contract";
import { storage } from "mechanaria-engine-core/systems/backend/storage";
import descriptor from "./descriptor.json" with { type: "json" };
import { createLedger } from "./ledger.ts";
import { createWallet } from "./wallet.ts";

/** Play money, in records of the server's own. */
export const wallet = defineModule(descriptor, (context, descriptor) =>
  createWallet(context, descriptor, createLedger(context.system(storage))),
);
