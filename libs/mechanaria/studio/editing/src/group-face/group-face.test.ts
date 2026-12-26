import { describe, expect, it } from "vitest";
import { groupsGame, groupsWorld, openStandIn } from "../stand-in/index.ts";
import { gameBoard, groupBoard, groupTrail } from "./index.ts";

async function opened() {
  const { studio } = await openStandIn({
    document: groupsGame,
    world: groupsWorld,
  });
  const { game, reading } = studio.document.read();
  const scenes = studio.scenes.read();
  const group = (title: string) => {
    const node = reading.top.children.find((child) => child.title === title);
    if (!node) throw new Error(`No group called ${title}.`);
    const board = groupBoard(game, reading, node.path);
    if (!board) throw new Error(`${title} is no group.`);
    return board;
  };
  return { game, reading, scenes, group };
}

describe("the edges of a group", () => {
  it("leads an exposed trigger and its event to the child", async () => {
    const { group } = await opened();
    const { triggers, events } = group("Cabinet");
    expect(triggers.find(({ name }) => name === "spin")).toEqual({
      name: "spin",
      text: "spin(speed)",
      finishes: "spun",
      behind: [{ kind: "trigger", child: "wheel", name: "spin" }],
    });
    expect(events.find(({ name }) => name === "spun")?.behind).toEqual([
      { kind: "event", child: "wheel", name: "spun" },
    ]);
    expect(events.find(({ name }) => name === "clicked")?.behind).toEqual([
      { kind: "event", child: "wheel", name: "tick" },
    ]);
  });

  it("leads its own trigger to the orchestration that answers it", async () => {
    const { group } = await opened();
    const { triggers, events, orchestrations } = group("Cabinet");
    expect(triggers.find(({ name }) => name === "celebrate")?.behind).toEqual([
      { kind: "answer", orchestration: "celebrateIt" },
    ]);
    expect(events.find(({ name }) => name === "celebrated")?.behind).toEqual([
      { kind: "answer", orchestration: "celebrateIt" },
    ]);
    expect(orchestrations.find(({ name }) => name === "celebrateIt")).toEqual(
      expect.objectContaining({
        on: "celebrate",
        announces: "celebrated",
        calls: ["wheel.stop"],
        runs: ["Rest"],
      }),
    );
    expect(
      orchestrations.find(({ name }) => name === "rest"),
    ).not.toHaveProperty("on");
  });

  it("names a child that is exposed whole, and the exposed setting", async () => {
    const { group } = await opened();
    const { whole, settings, children } = group("Cabinet");
    expect(whole).toEqual([{ name: "light", child: "lamp" }]);
    expect(children.find(({ name }) => name === "lamp")?.whole).toEqual([
      "light",
    ]);
    expect(settings).toContainEqual({
      name: "turns",
      title: "Turns",
      from: "Wheel",
    });
  });

  it("shows a group inside a group, with its path back to the game", async () => {
    const { game, reading, group } = await opened();
    const { triggers, children } = group("Cabinet");
    const drawer = children.find(({ name }) => name === "drawer");
    if (!drawer) throw new Error("No drawer.");
    expect(drawer.node.kind).toBe("group");
    expect(drawer.triggers).toEqual([
      { name: "shut", text: "shut()", outside: ["shut"] },
    ]);
    expect(drawer.events).toEqual([{ name: "closed", outside: ["closed"] }]);
    expect(triggers.find(({ name }) => name === "shut")?.behind).toEqual([
      { kind: "trigger", child: "drawer", name: "shut" },
    ]);
    expect(
      groupTrail(reading.top, drawer.node.path).map(({ title }) => title),
    ).toEqual(["Stand-in", "Cabinet", "Drawer"]);
    expect(
      groupBoard(game, reading, drawer.node.path)?.triggers.map(
        ({ behind }) => behind,
      ),
    ).toEqual([[{ kind: "answer", orchestration: "shutIt" }]]);
  });

  it("marks the orchestration that the game replaces", async () => {
    const { group } = await opened();
    expect(
      group("Turner").orchestrations.map(({ title, overridden, on }) => ({
        title,
        overridden,
        on,
      })),
    ).toEqual([
      { title: "Turn at the start", overridden: false, on: "round-started" },
      { title: "Turn twice", overridden: true, on: "wheel.tick" },
    ]);
  });

  it("is only for the game and groups", async () => {
    const { game, reading, group } = await opened();
    const wheel = group("Cabinet").children[0];
    expect(wheel?.node.kind).toBe("module");
    expect(groupTrail(reading.top, wheel?.node.path ?? "")).toEqual([]);
    expect(groupBoard(game, reading, "nowhere")).toBeUndefined();
  });
});

describe("the game as the top group", () => {
  it("has a card for each child with its references", async () => {
    const { reading, scenes } = await opened();
    const { cards, orchestrations } = gameBoard(reading, scenes);
    expect(cards.map(({ node, type }) => [node.title, type])).toEqual([
      ["Cabinet", undefined],
      ["Turner", undefined],
    ]);
    expect(cards[1]?.references).toEqual([
      {
        label: "Wheel",
        byName: 0,
        moved: false,
        target: ["main", "spare"],
      },
    ]);
    expect(cards[0]?.references).toEqual([
      { label: "Wheel", byName: 0, moved: false },
      { label: "Lamp", byName: 0, moved: false },
      { label: "Drawer · Wheel", byName: 0, moved: false },
    ]);
    expect(orchestrations).toEqual({ count: 0, problem: false });
  });

  it("counts the parts found by name, and marks a part set by hand", async () => {
    const { studio } = await openStandIn();
    const { reading } = studio.document.read();
    const [meter, button] = gameBoard(reading, studio.scenes.read()).cards;
    expect([meter?.type, button?.type]).toEqual([undefined, "Button"]);
    expect(button?.references).toEqual([
      {
        label: "root",
        byName: 1,
        moved: false,
        target: ["main", "button"],
      },
    ]);
    expect(meter?.references).toEqual([
      {
        label: "Lamp",
        byName: 0,
        moved: false,
        target: ["main", "lamp"],
      },
      {
        label: "Counter",
        byName: 0,
        moved: false,
        target: ["main", "counter"],
      },
      {
        label: "Counter · Number",
        byName: 0,
        moved: true,
        target: ["main", "spare"],
      },
    ]);
  });
});
