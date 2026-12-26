import { describe, expect, it } from "vitest";
import type { Condition, Json } from "../contract/index.ts";
import { createModel } from "../model/index.ts";
import { holds, needed, valueOf } from "./values.ts";

const model = createModel({
  lifecycle: { type: "text", start: "idle" },
  "shown.win": { type: "money", start: "900" },
  spin: { type: "data", start: { debited: "outer" } },
  "spin.debited": { type: "data", start: { outcome: "refused" } },
  grid: { type: "data", start: [["A", "B"], ["C"]] },
});
const from = {
  model,
  local: {
    event: { type: "award-applied", count: 7, "win-id": "w1" },
    win: { positions: [{ reel: 2 }] },
  },
};
const at = (path: string) => valueOf({ from: path }, from);

describe("a path", () => {
  it.each<[string, Json]>([
    ["lifecycle", "idle"],
    ["shown.win", "900"],
    ["grid", [["A", "B"], ["C"]]],
    ["grid.0.1", "B"],
    ["event.type", "award-applied"],
    ["event.win-id", "w1"],
    ["win.positions.0.reel", 2],
  ])("%s", (path, value) => expect(at(path)).toEqual(value));

  it("starts with the longest field that fits", () => {
    expect(at("spin.debited.outcome")).toBe("refused");
  });

  it("gives a list's length as count, and an object's own count", () => {
    expect(at("grid.count")).toBe(2);
    expect(at("grid.0.count")).toBe(2);
    expect(at("event.count")).toBe(7);
  });

  it.each([
    "event.nothing",
    "event.type.inside",
    "event.constructor",
    "claimed",
    "grid.9",
    "grid.length",
    "grid.-0",
    "grid.00",
    "grid.01",
    "grid.1e0",
    "grid.0x1",
    "lifecycle.count",
    "nowhere",
  ])("%s leads nowhere", (path) => {
    expect(at(path)).toBeUndefined();
    expect(() => needed({ from: path }, from)).toThrow(path);
  });

  it("tells a value of null from a missing one", () => {
    expect(needed({ value: null }, from)).toBeNull();
  });
});

describe("a condition", () => {
  const check = (left: Json, is: Condition["is"], right: Json) =>
    holds({ left: { value: left }, is, right: { value: right } }, from);

  it("compares any JSON for equality, whatever the order of names", () => {
    expect(check({ a: 1, b: [2] }, "equal", { b: [2], a: 1 })).toBe(true);
    expect(check([1, 2], "equal", [2, 1])).toBe(false);
    expect(check([], "equal", {})).toBe(false);
    expect(check({ a: 1 }, "not-equal", { b: 1 })).toBe(true);
    expect(check("5", "equal", 5)).toBe(false);
  });

  it("orders numbers", () => {
    expect(check(2, "above", 10)).toBe(false);
    expect(check(10, "at-least", 10)).toBe(true);
    expect(check(-1, "below", 0.5)).toBe(true);
    expect(check(1, "at-most", 0)).toBe(false);
  });

  it("orders money by its amount, at any size", () => {
    expect(check("9", "below", "10")).toBe(true);
    const large = "900719925474099267";
    expect(check(`${large}2`, "above", `${large}1`)).toBe(true);
    expect(check(`${large}1`, "at-most", `${large}1`)).toBe(true);
  });

  it("puts nothing else in order", () => {
    expect(() => check("5", "above", 4)).toThrow("order");
    expect(() => check("b", "above", "a")).toThrow("order");
    expect(() => check(null, "at-least", 0)).toThrow("order");
  });

  it("fails when a side is missing, also when it asks for a difference", () => {
    const missing = { from: "event.nothing" };
    for (const is of ["equal", "not-equal"] as const) {
      expect(() =>
        holds({ left: missing, is, right: { value: 1 } }, from),
      ).toThrow("event.nothing");
    }
  });
});
