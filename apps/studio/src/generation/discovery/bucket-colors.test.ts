import { expect, it } from "vitest";
import { rangeColor } from "../../model/live-mix-display";
import { vesselShade } from "./format";

it("keeps Targets and Generate aligned and reserves slate for no win", () => {
  const expected = [0, 1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1].map(
    (index) => `var(--color-bucket-${index})`,
  );
  expect(expected.map((_, index) => rangeColor(index - 1))).toEqual(expected);
  expect(expected.map((_, index) => vesselShade(index))).toEqual(expected);
});
