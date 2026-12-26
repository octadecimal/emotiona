import {
  createRunning,
  systemDescriptorSchema,
  type RunningSystem,
  type SystemContract,
} from "../../../contract/index.ts";

/** Only orchestrations use the network, so a module gets nothing from it. */
export type Network = Readonly<Record<string, never>>;

/** A draft. The slice that builds the network owns it. */
export const network: SystemContract<Network> = {
  descriptor: systemDescriptorSchema.parse({
    name: "network",
    about: "Talks to the backend.",
    triggers: {
      requestRound: {
        about: "Sends the bet with a new request id.",
        with: { bet: { type: "money" } },
        finishes: "roundReceived",
      },
    },
    events: { roundReceived: {}, disconnected: {}, reconnected: {} },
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
