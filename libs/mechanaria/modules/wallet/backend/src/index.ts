import { defineModule } from "mechanaria-engine-core/contract";
import {
  onePerStorage,
  storage,
} from "mechanaria-engine-core/systems/backend/storage";
import descriptor from "./descriptor.json" with { type: "json" };
import { createLedger } from "./ledger.ts";
import { createWallet } from "./wallet.ts";

/** One set of books for each storage, so two wallets never spend the same money. */
const ledgerOf = onePerStorage((storage) => createLedger(storage));

/** Play money, in records of the server's own. */
export const wallet = defineModule(descriptor, (context, descriptor) =>
  createWallet(context, descriptor, ledgerOf(context.system(storage))),
);
