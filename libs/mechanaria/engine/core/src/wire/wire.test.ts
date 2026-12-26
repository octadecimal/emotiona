import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format } from "prettier";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { samplesIn, schemas } from "../document/samples.test-support.ts";
import { checkRecordedRound } from "./index.ts";
import { wire } from "./wire.test-support.ts";

const kinds = Object.entries(wire);

describe.each(kinds)("%s", (kind, { schema, problems }) => {
  const file = new URL(`${kind}.schema.json`, schemas);
  const valid = samplesIn(`valid/wire/${kind}`);

  it.each(valid)("passes the sample $name", ({ json }) => {
    expect(problems(json)).toEqual([]);
    // It is plain JSON: nothing is lost or added on the way.
    expect(schema.parse(json)).toEqual(json);
  });

  // To write the files again: corepack pnpm exec vitest run --update
  it("has a JSON Schema that matches the TypeScript", async () => {
    const json = z.toJSONSchema(schema, { io: "input" });
    await expect(
      await format(JSON.stringify(json), { parser: "json" }),
    ).toMatchFileSnapshot(fileURLToPath(file));
  });

  it("has a JSON Schema that refuses the samples that break it, and only those", () => {
    const committed = z.fromJSONSchema(
      JSON.parse(readFileSync(file, "utf8")) as z.core.JSONSchema.JSONSchema,
    );
    for (const { name, json } of valid) {
      expect([name, committed.safeParse(json).success]).toEqual([name, true]);
    }
    for (const { name, json } of samplesIn(`invalid/${kind}`)) {
      const { document, fails } = json as {
        document: unknown;
        fails: { rule: unknown };
      };
      expect([name, committed.safeParse(document).success]).toEqual([
        name,
        fails.rule !== "schema",
      ]);
    }
  });
});

it("says which kinds of event it carries when it refuses one", () => {
  const [sample] = samplesIn("valid/wire/recorded-round");
  const round = sample?.json as { events: { payload: unknown }[] };
  const checked = checkRecordedRound({
    ...round,
    events: [{ ...round.events[0], payload: { kind: "cells-revealed" } }],
  });

  expect(checked.ok ? "" : checked.problems[0]?.message).toBe(
    'The event kind "cells-revealed" is not carried. A round holds round-started, spin-started, drawn, grid-revealed, win-rules-evaluated, award-applied and round-completed.',
  );
});
