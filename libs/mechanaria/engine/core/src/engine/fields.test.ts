import { fileURLToPath } from "node:url";
import { format } from "prettier";
import { expect, it } from "vitest";
import { fieldsSchema, fitsType } from "../contract/index.ts";
import { schemas } from "../document/samples.test-support.ts";
import { engineFields } from "./index.ts";

// To write the file again: corepack pnpm exec vitest run --update
it("is what the checks of the sample libraries read", async () => {
  await expect(
    await format(JSON.stringify(engineFields), { parser: "json" }),
  ).toMatchFileSnapshot(
    fileURLToPath(
      new URL("samples/valid/frontend/fields/engine.json", schemas),
    ),
  );
});

it("starts every field with a value of its type", () => {
  expect(fieldsSchema.parse(engineFields)).toEqual(engineFields);
  for (const [name, { type, start }] of Object.entries(engineFields)) {
    expect([name, fitsType(type, start)]).toEqual([name, true]);
  }
});
