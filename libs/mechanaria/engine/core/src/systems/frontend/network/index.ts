import {
  createRunning,
  systemDescriptorSchema,
  type RunningSystem,
  type SystemContract,
} from "../../../contract/index.ts";

/** Only orchestrations use the network, so a module gets nothing from it. */
export type Network = Readonly<Record<string, never>>;

export const network: SystemContract<Network> = {
  descriptor: systemDescriptorSchema.parse({
    name: "network",
    about: "Talks to the server, and tells the engine what it says.",
    triggers: {
      requestRound: {
        about:
          "Asks for a round with a new request id. While something is asked already, it asks for nothing more, and finishes with that.",
        with: { bet: { type: "money" } },
        finishes: "roundReceived",
      },
    },
    events: {
      roundReceived: {
        about: "The server answered, and the engine has the answer.",
      },
      resumed: {
        about: "A session goes on, and its last round is shown at its end.",
        with: { bet: { type: "money", about: "The bet of that round." } },
      },
      refused: {
        about: "The balance did not cover the bet. Nothing was taken.",
      },
      voided: { about: "The round did not count, and its bet was given back." },
      disconnected: {
        about: "The server does not answer. It is asked again until it does.",
      },
      delayed: {
        about:
          "The server answers, but a round of the session is not closed yet. It is asked again until it is.",
      },
      reconnected: {
        about: "After `disconnected` or `delayed`, the answer came.",
      },
    },
  }),
};

/** A network for tests, which tells `ask` of each bet and has no round to give. */
export function createStandInNetwork(
  ask: (bet: string) => void | Promise<void>,
): RunningSystem<Network> {
  return {
    contract: network,
    system: {},
    running: createRunning(network.descriptor, () => ({
      triggers: { requestRound: ({ bet }) => ask(bet as string) },
    })),
  };
}
