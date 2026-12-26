import { fileURLToPath } from "node:url";
import { format } from "prettier";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { systemDescriptorSchema } from "../../../contract/index.ts";
import { samplesIn, schemas } from "../../../document/samples.test-support.ts";
import { assetManifestSchema, assets, createStandInAssets } from "./index.ts";

it("uses its own descriptor as its sample", () => {
  const sample = samplesIn("valid/frontend/systems").find(
    ({ name }) => name === "assets",
  );
  expect(systemDescriptorSchema.parse(sample?.json)).toEqual(assets.descriptor);
});

it("gives what is loaded, and refuses the rest", () => {
  const { system, running } = createStandInAssets({
    images: { table: new Uint8Array([1, 2]) },
  });
  expect([...system.image("table")]).toEqual([1, 2]);
  expect(() => system.image("lamp")).toThrow("lamp");
  expect(() => system.sound("table")).toThrow("table");
  expect(running.read("progress")).toBe(1);
});

describe("the asset manifest", () => {
  // To write the file again: corepack pnpm exec vitest run --update
  it("matches its committed JSON Schema", async () => {
    const json = z.toJSONSchema(assetManifestSchema, { io: "input" });
    await expect(
      await format(JSON.stringify(json), { parser: "json" }),
    ).toMatchFileSnapshot(
      fileURLToPath(new URL("assets.schema.json", schemas)),
    );
  });

  const manifest = (file: string, more: object = {}) => ({
    images: { table: { levels: [{ file }], ...more } },
    sounds: { chime: { levels: [{ file: "sounds/chime.wav" }], seconds: 0.5 } },
  });
  const passes = (json: unknown) => assetManifestSchema.safeParse(json).success;

  it("has one level of quality for each file", () => {
    expect(passes(manifest("images/table.png"))).toBe(true);
    expect(passes(manifest("a.png", { levels: [] }))).toBe(false);
    expect(
      passes(manifest("a.png", { levels: [{ file: "a" }, { file: "b" }] })),
    ).toBe(false);
  });

  it.each(["/table.png", "../table.png", "https://a.example/b.png", "a//b"])(
    "refuses a file that is not beside it: %s",
    (file) => expect(passes(manifest(file))).toBe(false),
  );
});
