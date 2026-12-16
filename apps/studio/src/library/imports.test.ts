import { describe, expect, it } from "vitest";
import { orchardLines } from "../studio-preview/lines-starter";
import {
  decodeLinesDraft,
  linesAuthoringJson,
} from "../studio-preview/lines-draft";
import {
  adoptLibraryParts,
  exportDefinition,
  previewDefinition,
  previewTable,
} from "./imports";
import { preserveFeatureTrigger } from "./feature-trigger";

describe("Studio library imports", () => {
  const source = decodeLinesDraft({
    ...orchardLines,
    strips: [["cherry"], ["lemon", "cherry"], ["bell"], ["star"], ["seven"]],
    reelConstraints: [
      { reel: 0, fixed: 1, counts: [{ symbolId: "cherry", count: 1 }] },
    ],
  });

  it("round-trips mixed reel lengths and authoring dependencies", () => {
    expect(previewDefinition(exportDefinition(source))).toEqual(source);
    expect(() =>
      previewDefinition(
        exportDefinition(source).replace(
          '"version":1',
          '"version":1,"version":1',
        ),
      ),
    ).toThrow(/duplicate/i);
    expect(() =>
      previewDefinition(
        exportDefinition(source).replace(
          '"draft":{',
          '"draft":{"freeSpins":{"modeId":"free-spins"},',
        ),
      ),
    ).toThrow();
  });

  it("imports a versioned base definition with exact total-wager payouts", () => {
    const value = previewDefinition(linesAuthoringJson(source));
    expect(value.strips).toEqual(source.strips);
    expect(value.awards).toContainEqual({
      symbolId: "cherry",
      count: 3,
      multiplier: "0.1",
    });
    expect(() =>
      previewDefinition(
        linesAuthoringJson(source).replace('"base"', '"external"'),
      ),
    ).toThrow(/mode/i);
  });

  it("refuses unsupported or invalid round constraints before importing", () => {
    const file = exportDefinition(source).replace(
      '"targets":{',
      '"targets":{"roundTargets":[{"condition":"feature-entry"}],',
    );
    expect(() => previewDefinition(file)).toThrow();
  });

  it("keeps a reachable Free Spins trigger across reel changes", () => {
    const before = {
      ...source,
      freeSpins: {
        modeId: "free-spins",
        symbolId: "seven",
        entryThreshold: 3,
        retriggerThreshold: 3,
        initialSpins: 2,
        retriggerSpins: 3,
        initialMultiplier: 1,
        multiplierIncrement: 1,
      },
    };
    const after = {
      ...before,
      strips: before.strips.map((strip) =>
        strip.map((id) => (id === "seven" ? "cherry" : id)),
      ),
    };
    expect(() => preserveFeatureTrigger(before, after)).toThrow(
      /Free Spins entry/u,
    );
    const independent = { ...before, source: "independent" as const };
    expect(
      preserveFeatureTrigger(independent, { ...after, source: "independent" }),
    ).toMatchObject({ strips: after.strips });
  });

  it("maps symbol IDs for selected dependencies without modifying either draft", () => {
    const destination = decodeLinesDraft({
      ...orchardLines,
      symbols: [
        ...orchardLines.symbols,
        { ...orchardLines.symbols[0], id: "berry" },
        { ...orchardLines.symbols[0], id: "disabled", enabled: false },
      ],
    });
    const mapped = adoptLibraryParts(destination, source, ["reels"], {
      cherry: "berry",
    });
    expect(mapped.strips[1]).toEqual(["lemon", "berry"]);
    expect(mapped.reelConstraints?.[0]?.counts).toEqual([
      { symbolId: "berry", count: 1 },
    ]);
    expect(destination.strips).toEqual(orchardLines.strips);
    expect(source.strips[1]).toEqual(["lemon", "cherry"]);
    expect(() =>
      adoptLibraryParts(destination, source, ["reels"], { cherry: "lemon" }),
    ).toThrow(/distinct/i);
    expect(() =>
      adoptLibraryParts(destination, source, ["reels"], { cherry: "disabled" }),
    ).toThrow(/enabled symbol/i);
  });

  it("allows settings-only mappings to disabled symbols in mixed imports", () => {
    const plum = {
      ...source.symbols[0],
      id: "plum",
      name: "Plum",
      enabled: false,
    };
    const current = decodeLinesDraft({
      ...source,
      symbols: [...source.symbols, plum],
    });
    const template = decodeLinesDraft({
      ...source,
      symbols: [...source.symbols, { ...plum, name: "Purple plum" }],
      paytable: {
        increment: "0.1",
        rules: [{ symbolId: "plum", count: 3, policy: "Disabled" }],
      },
    });

    const settings = adoptLibraryParts(current, template, ["symbols"], {});
    expect(settings.symbols.at(-1)).toMatchObject({
      id: "plum",
      name: "Purple plum",
      enabled: false,
    });
    const mixed = adoptLibraryParts(
      current,
      template,
      ["symbols", "reels", "pays"],
      {},
    );
    expect(mixed.symbols.at(-1)).toMatchObject({
      id: "plum",
      name: "Purple plum",
      enabled: false,
    });
    expect(mixed.paytable?.rules).toEqual([
      { symbolId: "plum", count: 3, policy: "Disabled" },
    ]);
    expect(() =>
      adoptLibraryParts(current, template, ["symbols", "reels"], {
        cherry: "plum",
        plum: "cherry",
      }),
    ).toThrow(/enabled symbol/i);
    expect(() =>
      adoptLibraryParts(current, template, ["symbols", "pays"], {
        lemon: "plum",
        plum: "lemon",
      }),
    ).toThrow(/enabled symbol/i);
    expect(
      adoptLibraryParts(current, template, ["symbols"], {
        lemon: "plum",
        plum: "lemon",
      }).symbols.at(-1),
    ).toMatchObject({ id: "plum", name: "Lemon", enabled: false });
  });

  it("requires explicit units and refuses formula cells, missing symbols and duplicate stops", () => {
    const header = "reel (1-based)\tstop (1-based)\tsymbol ID\n";
    const rows =
      "1\t1\tcherry\n2\t1\tlemon\n2\t2\tcherry\n3\t1\tbell\n4\t1\tstar\n5\t1\tseven";
    expect(previewTable(header + rows, orchardLines, "strips").strips).toEqual(
      source.strips,
    );
    expect(() =>
      previewTable(
        header + rows.replace("lemon", "unknown"),
        orchardLines,
        "strips",
      ),
    ).toThrow(/unknown symbol/i);
    expect(() =>
      previewTable(
        header + rows.replace("lemon", '" =SUM(1)"'),
        orchardLines,
        "strips",
      ),
    ).toThrow(/formula/i);
    expect(() =>
      previewTable(header + rows + "\n2\t1\tlemon", orchardLines, "strips"),
    ).toThrow(/duplicate/i);
    expect(() =>
      previewTable("symbol ID,count,pay\ncherry,3,1", orchardLines, "paytable"),
    ).toThrow(/header/i);
    expect(
      previewTable(
        "symbol ID,match count,total wager multiplier\ncherry,3,1.25",
        orchardLines,
        "paytable",
      ).awards,
    ).toEqual([{ symbolId: "cherry", count: 3, multiplier: "1.25" }]);
  });
});
