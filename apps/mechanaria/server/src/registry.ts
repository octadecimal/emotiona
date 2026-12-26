import type { ModuleLibrary, Registry } from "mechanaria-engine-core/contract";
import { playMoneyOperator } from "mechanaria-play-money-operator-backend";
import {
  createRoundPicker,
  type MathPackage,
} from "mechanaria-round-picker-backend";
import { roundStore } from "mechanaria-round-store-backend";
import { session } from "mechanaria-session-backend";
import { wallet as playMoney } from "mechanaria-wallet-backend";

/**
 * Every module and group library of the server. A document links only to these. The
 * picker needs the math package, which is read once and not for each request. A test
 * can give a wallet that fails.
 */
export const registryFor = (
  math: Pick<MathPackage, "pick">,
  wallet: ModuleLibrary = playMoney,
): Registry => [
  session,
  wallet,
  createRoundPicker(math),
  roundStore,
  playMoneyOperator,
];
