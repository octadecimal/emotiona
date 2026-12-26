import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkMathFacts } from "mechanaria-engine-core/math";
import { checkRecordedRound } from "mechanaria-engine-core/wire";
import { describe, expect, it } from "vitest";
import { entry } from "./archive.test-support.ts";

// The core may import no game, so it keeps copies of the sample rounds. This is the
// place that may read both.
const math = join(import.meta.dirname, "../math");
const samples = join(
  import.meta.dirname,
  "../../../engine/core/schemas/samples/valid/wire",
);

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

const lines = entry(
  readFileSync(join(math, "pocket-lines.tar")),
  "events.ndjson",
)
  .trimEnd()
  .split("\n");
const rounds = lines.map((line): unknown => JSON.parse(line));

describe("the wire contract", () => {
  it.each(["loss", "win"])("keeps a copy of the %s round", (name) => {
    expect(readJson(join(samples, `recorded-round/${name}.json`))).toEqual(
      readJson(join(math, `rounds/${name}.json`)),
    );
  });

  it("carries every round of the package as it is recorded", () => {
    expect(rounds).toHaveLength(63);
    for (const round of rounds) {
      const checked = checkRecordedRound(round);
      expect(checked.ok ? [] : checked.problems).toEqual([]);
      if (checked.ok) expect(checked.value).toEqual(round);
    }
  });

  it("has the math facts of this package as its sample", () => {
    const facts = checkMathFacts(
      readJson(join(samples, "math-facts/pocket-lines.json")),
    );
    const { mathHash } = readJson(join(math, "identity.json")) as {
      mathHash: string;
    };
    const kinds = new Set(
      lines.flatMap((line) =>
        [...line.matchAll(/"kind":"([a-z-]+)"/g)].map(([, kind]) => kind),
      ),
    );

    expect(facts.ok && facts.value.identity).toBe(mathHash);
    expect(facts.ok && [...facts.value.events].sort()).toEqual(
      [...kinds].sort(),
    );
  });
});
