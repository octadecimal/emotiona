import { expect, it } from "vitest";
import { createSessionGame } from "./session";

it("creates independent game IDs regardless of title or kind", () => {
  const personal = createSessionGame("personal", "Solar Ridge");
  const replacement = createSessionGame("personal", "Solar Ridge");
  const example = createSessionGame("example", "Solar Ridge");

  expect(personal.id).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(new Set([personal.id, replacement.id, example.id]).size).toBe(3);
});
