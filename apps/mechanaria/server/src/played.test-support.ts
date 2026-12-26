// The real server, with what a browser test decides in advance:
//
//   node played.test-support.ts --data <folder> --port <number> [--rounds loss,win]
//     [--seed <number>] [--balance <money>] [--pause-after <step>]
//
// Without `--rounds` it picks as the package says, from a source that the seed fixes.
// With it, a pick fails once they are played.
import { parseArgs } from "node:util";
import { createStandInRandom } from "mechanaria-engine-core/systems/backend/random/stand-in";
import { pausableSteps } from "./pause.ts";
import { archive, game, picking, rounds } from "./server.test-support.ts";
import { startServer } from "./start.ts";

const { values } = parseArgs({
  options: {
    data: { type: "string", default: "" },
    port: { type: "string", default: "" },
    rounds: { type: "string" },
    seed: { type: "string" },
    balance: { type: "string", default: "100000" },
    "pause-after": { type: "string" },
  },
});
const { operator } = game.backend.children;
const names = values.rounds
  ?.split(",")
  .map(
    (name) => (name === "win" ? "win" : "loss") satisfies keyof typeof rounds,
  );
const pauseAfter = pausableSteps.find((one) => one === values["pause-after"]);

await startServer({
  game: {
    ...game,
    backend: {
      children: {
        operator: { ...operator, settings: { startBalance: values.balance } },
      },
    },
  },
  math: names ? picking(...names) : archive,
  data: values.data,
  port: Number(values.port),
  ...(values.seed && { random: createStandInRandom(Number(values.seed)) }),
  ...(pauseAfter && { pauseAfter }),
  log: (line) => console.log(line),
});
