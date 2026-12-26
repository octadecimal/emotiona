import { published } from "mechanaria-engine-core/contract";
import { expect, it } from "vitest";
import { registry } from "./index.ts";

it("lists each library once", () => {
  expect(registry.map((library) => published(library).name)).toEqual([
    "mechanaria-wallet-backend",
    "mechanaria-round-store-backend",
  ]);
});
