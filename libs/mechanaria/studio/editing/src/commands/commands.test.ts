import { describe, expect, it } from "vitest";
import { commandSchema } from "./index.ts";

const at = { link: "frontend/children/reelSet", name: "reels.root" };
const position = { before: "speed", listBefore: "references" };
const target = { scene: "main", element: "reel-1" };

describe("the schema for commands", () => {
  it.each([
    ["set-setting", { command: "set-setting", at, value: 3 }],
    [
      "set-setting with a position",
      { command: "set-setting", at, value: "fast", position },
    ],
    [
      "set-setting of a setting that is on or off",
      { command: "set-setting", at, value: false },
    ],
    ["clear-setting", { command: "clear-setting", at }],
    [
      "set-reference to an element",
      { command: "set-reference", at, target, position: {} },
    ],
    [
      "set-reference to a sound",
      { command: "set-reference", at, target: { sound: "spin" } },
    ],
    ["clear-reference", { command: "clear-reference", at }],
    [
      "a link inside a group of the game's own",
      {
        command: "clear-setting",
        at: { link: "frontend/children/hud/group/children/win", name: "time" },
      },
    ],
  ])("accepts %s", (_, command) => {
    expect(commandSchema.safeParse(command)).toEqual({
      success: true,
      data: command,
    });
  });

  it.each([
    ["a command it does not know", { command: "add-module", at }],
    ["no command", { at, value: 1 }],
    ["a setting without a value", { command: "set-setting", at }],
    ["a value that is a list", { command: "set-setting", at, value: [1] }],
    [
      "a value that is no number",
      { command: "set-setting", at, value: Number.NaN },
    ],
    ["a reference without a target", { command: "set-reference", at }],
    [
      "a target that is neither an element nor a sound",
      { command: "set-reference", at, target: { scene: "main" } },
    ],
    ["a name it does not take", { command: "clear-setting", at, value: 1 }],
    [
      "a link in the backend's graph",
      {
        command: "clear-setting",
        at: { link: "backend/children/wallet", name: "limit" },
      },
    ],
    [
      "a name that is no name",
      { command: "clear-setting", at: { ...at, name: "reels/root" } },
    ],
  ])("refuses %s", (_, command) => {
    expect(commandSchema.safeParse(command).success).toBe(false);
  });
});
