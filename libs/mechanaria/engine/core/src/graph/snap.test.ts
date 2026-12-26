import { expect, it } from "vitest";
import {
  event,
  keep,
  lamp,
  move,
  onEvent,
  onRound,
  run,
  shown,
} from "./stand-ins.test-support.ts";

it("goes on working after what comes first in a snap has failed", async () => {
  const stage = run({
    children: {
      one: lamp("one", { settings: { speaks: true } }),
      two: lamp("two"),
    },
    fields: { ...shown("one", "two"), heard: { type: "data", start: null } },
    orchestrations: {
      it: onRound("drawn", [move("one", "on")]),
      speak: onEvent("one", "pressed", keep("heard", "shown.two")),
    },
  });
  const { graph } = stage;
  const snaps = () => ["one", "two"].map((name) => stage.lamp(name).snaps());
  const quiet = graph.model.reader.subscribe(["shown.two"], () => {
    throw new Error("it cannot draw");
  });

  // The failure goes to whoever asked, once everything is drawn from what is set.
  expect(() => graph.snap(() => graph.model.write("shown.two", "new"))).toThrow(
    "it cannot draw",
  );
  expect(snaps()).toEqual([1, 1]);
  await stage.advance(1);
  expect(stage.lamp("two").drawn()).toBe("new");
  expect(graph.model.reader.read("heard")).toBe("new");
  quiet();

  graph.snap();
  expect(snaps()).toEqual([2, 2]);
  const { cancel } = graph.start(graph.answersTo(event("drawn")).phases);
  await stage.advance(3);
  expect(stage.lamp("one").drawn()).toBe("moving");
  cancel();
  expect(stage.lamp("one").drawn()).toBe("off");
  graph.stop();
  expect(snaps()).toEqual([4, 3]);
});
