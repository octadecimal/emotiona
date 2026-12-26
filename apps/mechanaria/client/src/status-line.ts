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
  const { serverAway, roundOpen, balanceTooLow, roundVoided } = statusWords;
  const amount = (field: string) => BigInt(model.read(field) as string);
  /** The bet can change after a refusal, and also before the page hears of one. */
  const isTrue = (key: string | undefined) =>
    key !== balanceTooLow || amount("chosen.bet") > amount("shown.balance");
  const write = () => {
    const key = trouble ?? (isTrue(ended) ? ended : undefined);
    const text = key === undefined ? "" : word(key);
    if (line.textContent !== text) line.textContent = text;
  };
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
  model.subscribe(["lifecycle", "chosen.bet", "shown.balance"], () => {
    if (model.read("lifecycle") === "waiting") ended = undefined;
    write();
  });
}
