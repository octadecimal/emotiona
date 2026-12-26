import { expect, it } from "vitest";
import { createRandom } from "./index.ts";

it("draws anew each time", () => {
  const { system } = createRandom();
  expect(system.bytes(32)).toHaveLength(32);
  const ids = Array.from({ length: 1000 }, () => system.id());
  expect(new Set([...ids, createRandom().system.id()]).size).toBe(1001);
  expect(system.id()).toMatch(/^[0-9a-f]{32}$/);
});
