import type { ModelReader, Running } from "mechanaria-engine-core/contract";

/** The words of the page itself. The text table of the game has each of them. */
export const statusWords = {
  serverAway: "serverAway",
  roundOpen: "roundOpen",
  balanceTooLow: "balanceTooLow",
  roundVoided: "roundVoided",
} as const;

/**
 * Tells the player what the canvas cannot show: that the server is away, or how a round
 * ended that has nothing to show. It is there for as long as it is true.
 */
export function showStatus({
  line,
  network,
  model,
  word,
}: {
  /** Has the role `status`, so that a screen reader reads what is written there. */
  readonly line: HTMLElement;
  readonly network: Pick<Running, "listen">;
  readonly model: ModelReader;
  readonly word: (key: string) => string;
}) {
  let trouble: string | undefined;
  let ended: string | undefined;
  const write = () => {
    const key = trouble ?? ended;
    const text = key === undefined ? "" : word(key);
    if (line.textContent !== text) line.textContent = text;
  };
  const { serverAway, roundOpen, balanceTooLow, roundVoided } = statusWords;
  const says = new Map<string, () => void>([
    ["disconnected", () => (trouble = serverAway)],
    ["delayed", () => (trouble = roundOpen)],
    ["reconnected", () => (trouble = undefined)],
    ["refused", () => (ended = balanceTooLow)],
    ["voided", () => (ended = roundVoided)],
  ]);
  network.listen((event) => {
    says.get(event)?.();
    write();
  });
  const amount = (field: string) => BigInt(model.read(field) as string);
  model.subscribe(["lifecycle", "chosen.bet", "shown.balance"], () => {
    const isCovered = amount("chosen.bet") <= amount("shown.balance");
    if (model.read("lifecycle") === "waiting") ended = undefined;
    else if (ended === balanceTooLow && isCovered) ended = undefined;
    write();
  });
}
