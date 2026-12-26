import {
  createRunning,
  systemDescriptorSchema,
  type RunningSystem,
  type SystemContract,
} from "../../../contract/index.ts";

/** Draws that nobody can guess, on a server that is not a test. */
export interface Random {
  /** What an exact sampler, such as the package reader's, takes its draws from. */
  bytes(length: number): Uint8Array;
  /** A whole number from 0, below the limit. Each is equally likely. */
  below(limit: number): number;
  /** A new id of 128 bits, in 32 hexadecimal digits. */
  id(): string;
}

export const random: SystemContract<Random> = {
  descriptor: systemDescriptorSchema.parse({
    name: "random",
    about: "Draws numbers that nobody can guess.",
    reads: {
      below: {
        about: "A whole number from 0, below the limit.",
        with: { limit: { type: "number" } },
        gives: "number",
      },
    },
  }),
};

const draws = 2 ** 48;

/** Everything that random offers, from one source of bytes. */
export function runRandom(
  bytes: (length: number) => Uint8Array,
): RunningSystem<Random> {
  const hex = (length: number) =>
    Array.from(bytes(length), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  const below = (limit: number) => {
    if (!Number.isInteger(limit) || limit < 1 || limit > draws) {
      throw new Error("The limit is a whole number from 1 to 2^48.");
    }
    // The last draws would make the low numbers likelier, so they are drawn again.
    const fair = draws - (draws % limit);
    for (;;) {
      const draw = Number.parseInt(hex(6), 16);
      if (draw < fair) return draw % limit;
    }
  };
  return {
    contract: random,
    system: { bytes, below, id: () => hex(16) },
    running: createRunning(random.descriptor, () => ({
      triggers: {},
      reads: { below: ({ limit }) => below(Number(limit)) },
    })),
  };
}
