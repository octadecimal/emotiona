import { published } from "mechanaria-engine-core/contract";
import { expect, it } from "vitest";
import { registryFor } from "./registry.ts";

it("lists each library once", () => {
  const registry = registryFor({
    pick() {
      throw new Error("Nothing is picked here.");
    },
  });
  expect(registry.map((library) => published(library).name)).toEqual([
    "mechanaria-session-backend",
    "mechanaria-wallet-backend",
    "mechanaria-round-picker-backend",
    "mechanaria-round-store-backend",
    "mechanaria-play-money-operator-backend",
  ]);
});
