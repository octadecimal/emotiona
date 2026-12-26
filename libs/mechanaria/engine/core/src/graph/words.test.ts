import { expect, it } from "vitest";
import { createRunning, defineModule, mustPass } from "../contract/index.ts";
import { engineFields } from "../engine/index.ts";
import { createStandInClock } from "../systems/clock/index.ts";
import { buildGraph } from "./index.ts";
import { gameOf, link } from "./stand-ins.test-support.ts";

it("finds words in the session's language, and reports each missing one once", () => {
  const reported: string[] = [];
  const words: string[] = [];
  let read = (): void => {};
  const sign = defineModule(
    { name: "test-sign-frontend", version: "0.1.0", title: "S", about: "S" },
    (context, descriptor) => {
      read = () => void words.push(context.word("win"), context.word("lose"));
      // A module may need a word as soon as it is made.
      read();
      return createRunning(descriptor, () => ({ triggers: {} }));
    },
  );
  const { model } = mustPass(
    "The graph",
    buildGraph({
      game: gameOf(
        { children: { sign: link("test-sign-frontend") } },
        { text: { en: { win: "Win" }, de: { win: "Gewinn" } } },
      ),
      side: "frontend",
      libraries: [sign],
      systems: [createStandInClock()],
      engineFields,
      report: (failure) => reported.push(String(failure)),
    }),
  );
  // Before the session starts, no word is missing yet.
  expect(words.splice(0)).toEqual(["win", "lose"]);
  expect(reported).toEqual([]);

  model.write("session.language", "en");
  read();
  read();
  model.write("session.language", "de");
  read();
  expect(words).toEqual(["Win", "lose", "Win", "lose", "Gewinn", "lose"]);
  expect(reported).toEqual([
    'Error: The text table has no word "lose" in "en".',
    'Error: The text table has no word "lose" in "de".',
  ]);
});
