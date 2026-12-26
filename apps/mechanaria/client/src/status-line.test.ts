import { engineFields } from "mechanaria-engine-core/engine";
import { createModel } from "mechanaria-engine-core/model";
import { expect, it } from "vitest";
import { showStatus } from "./status-line.ts";

/** The line with a network and a model that a test speaks for. */
function open() {
  const model = createModel({
    ...engineFields,
    "chosen.bet": { type: "money", start: "500" },
  });
  model.write("shown.balance", "300");
  model.write("lifecycle", "idle");
  let tell: (event: string) => void = () => {};
  const line = { textContent: "" };
  showStatus({
    line: line as HTMLElement,
    network: {
      listen(listener) {
        tell = (event) => listener(event, {});
        return () => {};
      },
    },
    model: model.reader,
    word: (key) => key,
  });
  return {
    write: (field: string, value: string) => model.write(field, value),
    /** What it says after each of these. */
    after: (...events: string[]) =>
      events.map((event) => {
        tell(event);
        return line.textContent;
      }),
    says: () => line.textContent,
  };
}

it("says that the server is away or busy for as long as it is", () => {
  const { after } = open();
  expect(
    after("disconnected", "delayed", "disconnected", "reconnected"),
  ).toEqual(["serverAway", "roundOpen", "serverAway", ""]);
});

it("says that the balance is too low until it is not", () => {
  const { after, write, says } = open();
  expect(after("refused")).toEqual(["balanceTooLow"]);
  // Still more than there is.
  write("chosen.bet", "400");
  expect(says()).toBe("balanceTooLow");
  write("chosen.bet", "300");
  expect(says()).toBe("");
  write("chosen.bet", "400");
  expect(says()).toBe("");

  after("refused");
  write("shown.balance", "400");
  expect(says()).toBe("");
});

it("says that a round was void until the next spin", () => {
  const { after, write, says } = open();
  expect(after("voided", "roundReceived")).toEqual([
    "roundVoided",
    "roundVoided",
  ]);
  write("chosen.bet", "100");
  expect(says()).toBe("roundVoided");
  write("lifecycle", "waiting");
  expect(says()).toBe("");
});

it("goes back to how the round ended when the server is there again", () => {
  const { after } = open();
  expect(after("voided", "disconnected", "reconnected")).toEqual([
    "roundVoided",
    "serverAway",
    "roundVoided",
  ]);
});
