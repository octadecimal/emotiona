import type { Problem } from "mechanaria-engine-core/contract";
import { describe, expect, it } from "vitest";
import { newProblems } from "./index.ts";

const problem: Problem = { rule: 18, at: "a/element", message: "No x." };

describe("the problems that a change brings", () => {
  it.each([
    ["one that was there", [problem], [problem], []],
    ["one that is gone", [problem], [], []],
    ["one that was not there", [], [problem], [problem]],
    [
      "one that is in another place now",
      [problem],
      [{ ...problem, at: "b/element" }],
      [{ ...problem, at: "b/element" }],
    ],
    [
      "one that says something else in the same place",
      [problem],
      [{ ...problem, message: "No y." }],
      [{ ...problem, message: "No y." }],
    ],
    [
      "one of another rule",
      [problem],
      [{ ...problem, rule: 2 }],
      [{ ...problem, rule: 2 }],
    ],
    ["one that is there twice now", [problem], [problem, problem], [problem]],
    ["two that stay two", [problem, problem], [problem, problem], []],
  ])("counts %s", (_, before, after, expected) => {
    expect(newProblems(before, after)).toEqual(expected);
  });
});
