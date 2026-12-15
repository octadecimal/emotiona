import { describe, expect, it, vi } from "vitest";
import exchanges from "../../../../../docs/reel-strips/v3/examples.json";
import { readReelShape } from "../draft/wire";
import { createArrangementClient, readArrangementResult } from "./client";

const fixtures = exchanges.filter(
  (entry) =>
    entry.request.path === "/api/v3/search" && entry.response.status === 200,
);

function requestFrom(fixture: (typeof fixtures)[number]) {
  return readReelShape(
    "SearchRequest",
    "body" in fixture.request ? fixture.request.body : null,
  );
}

describe("arrangement client", () => {
  it.each(fixtures)(
    "accepts $name from the authenticated transport",
    async (fixture) => {
      const request = requestFrom(fixture);
      const transport = vi.fn(() =>
        Promise.resolve(Response.json(fixture.response.body)),
      );
      const search = createArrangementClient(transport);
      const signal = new AbortController().signal;
      expect(await search(request, signal)).toEqual(fixture.response.body);
      expect(transport).toHaveBeenCalledWith(JSON.stringify(request), signal);
    },
  );

  it("rejects a selected spec that silently changes the source seed", () => {
    const fixture = fixtures.find(
      (example) => example.name === "arrangement-first",
    );
    if (!fixture) throw new Error("Missing arrangement fixture");
    const { spec } = requestFrom(fixture);
    const body = readReelShape("Search", fixture.response.body);
    const changed = {
      ...body,
      selected: {
        ...body.selected,
        spec: { ...body.selected.spec, seed: spec.seed + 1 },
      },
    };
    expect(() => readArrangementResult(changed, spec)).toThrow(/stop order/u);
  });
});
