import {
  createRunning,
  type Data,
  type ModuleContext,
  type ModuleDescriptor,
  type Running,
} from "mechanaria-engine-core/contract";
import { random } from "mechanaria-engine-core/systems/backend/random";
import {
  createQueue,
  onePerStorage,
  recordedSessionSchema,
  storage,
} from "mechanaria-engine-core/systems/backend/storage";
import { spinRequestSchema } from "mechanaria-engine-core/wire";
import { answerOf, isOpen, readRounds, type Round } from "./rounds.ts";

// The ids of a round's wallet calls come from its own, so a repeat has the same one.
const debitOf = ({ round }: Round) => `${round}-debit`;

/**
 * One set of rounds and one queue for each storage, so two round stores never open a
 * round twice. In turn, because what a step may follow depends on the one before it.
 */
const roundsOf = onePerStorage((storage) => ({
  rounds: readRounds(storage),
  inTurn: createQueue(),
}));

/** Runs the round store. It never waits, so a snap has nothing to cut short. */
export function createRoundStore(
  context: ModuleContext,
  descriptor: ModuleDescriptor,
): Running {
  const ids = context.system(random);
  const { rounds, inTurn } = roundsOf(context.system(storage));

  const found = (outcome: "new" | "repeated", round: Round): Data => ({
    outcome,
    round: round.round,
    debit: debitOf(round),
    answer: answerOf(round),
  });

  return createRunning(descriptor, () => ({
    triggers: {
      open: (data) =>
        inTurn(async () => {
          const session = recordedSessionSchema.parse(data["session"]);
          const { requestId: request, bet } = spinRequestSchema
            .pick({ requestId: true, bet: true })
            .parse({ requestId: data["request"], bet: data["bet"] });
          const before = rounds.asked(session, request);
          if (before && before.bet !== bet) {
            throw new Error(`"${request}" was sent with another bet.`);
          }
          if (before) return found("repeated", before);
          if (isOpen(rounds.last(session))) return { outcome: "busy" };
          return found(
            "new",
            await rounds.add({
              round: ids.id(),
              step: "opened",
              session,
              request,
              bet,
            }),
          );
        }),
      record: ({ round, step, recorded }) =>
        inTurn(async () =>
          nextMove(
            await rounds.add({
              round,
              step,
              ...(recorded !== undefined && { recorded }),
            }),
          ),
        ),
      close: ({ round, as, balance }) =>
        inTurn(async () => ({
          answer: answerOf(
            await rounds.add({ round, step: "closed", as, balance }),
          ),
        })),
      findUnfinished: () => ({ rounds: rounds.unfinished().map(toContinue) }),
      findLast: ({ session }) => {
        const last = rounds.last(recordedSessionSchema.parse(session));
        return last ? { answer: answerOf(last) } : {};
      },
    },
  }));
}

/** The wallet call that a round has come to, once the step before it is recorded. */
function nextMove(round: Round): Data {
  if (round.step === "pick-failed") {
    return { rollback: `${round.round}-rollback` };
  }
  if (!round.picked) return {};
  return { credit: `${round.round}-credit`, win: round.picked.win };
}

/** What it takes to go on with a round after a restart. */
function toContinue(round: Round): Data {
  const { session, request, bet, step, picked } = round;
  return {
    round: round.round,
    session,
    request,
    bet,
    step,
    debit: debitOf(round),
    ...(picked && { recorded: picked.recorded }),
    ...nextMove(round),
  };
}
