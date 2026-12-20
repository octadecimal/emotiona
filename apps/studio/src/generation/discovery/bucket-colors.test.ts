import { expect, it } from "vitest";
import { pocketLines } from "../../model/pocket-lines";
import { rangeColor } from "../../model/live-mix-display";
import { buildPlaceholderGroups, vesselShade } from "./format";

it("keeps Targets and Generate aligned and reserves slate for no win", () => {
  const expected = [0, 1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1].map(
    (index) => `var(--color-bucket-${index})`,
  );
  expect(expected.map((_, index) => rangeColor(index - 1))).toEqual(expected);
  expect(expected.map((_, index) => vesselShade({ rangeSlot: index }))).toEqual(
    expected,
  );
});

it("keeps the empty Below 1× slot before Pocket Lines starts generating", () => {
  const groups = buildPlaceholderGroups(pocketLines.targets, 100);
  expect(groups.map(vesselShade)).toEqual([-1, 1, 2, 3].map(rangeColor));
});
