import { mustPass } from "mechanaria-engine-core/contract";
import {
  recordedSessionSchema,
  recordsOf,
  type Storage,
} from "mechanaria-engine-core/systems/backend/storage";
import {
  checkRoundAnswer,
  moneySchema,
  recordedRoundSchema,
  spinRequestSchema,
  toMinorUnits,
  type RecordedRound,
  type RoundAnswer,
} from "mechanaria-engine-core/wire";
import { z } from "zod";

const module = "round-store";

const every = {
  module: z.literal(module),
  version: z.literal(1),
  round: z.string().min(1),
};
const recordSchema = z.discriminatedUnion("step", [
  z.strictObject({
    ...every,
    step: z.literal("opened"),
    session: recordedSessionSchema,
    request: spinRequestSchema.shape.requestId,
    bet: spinRequestSchema.shape.bet,
  }),
  z.strictObject({
    ...every,
    step: z.enum(["debited", "pick-failed", "credited"]),
  }),
  z.strictObject({
    ...every,
    step: z.literal("picked"),
    recorded: recordedRoundSchema,
  }),
  z.strictObject({
    ...every,
    step: z.literal("closed"),
    as: z.enum(["refused", "voided", "settled"]),
    balance: moneySchema,
  }),
]);
type StepRecord = z.output<typeof recordSchema>;
type Step = StepRecord["step"];
type End = (StepRecord & { step: "closed" })["as"];

/**
 * What may follow each step. `pick-failed` is recorded before the debit is rolled back,
 * so that a stop in between can never lead to another pick, and to a win without a bet.
 */
const follows: Readonly<Record<Step, readonly (Step | End)[]>> = {
  opened: ["debited", "refused"],
  debited: ["picked", "pick-failed"],
  picked: ["credited"],
  "pick-failed": ["voided"],
  credited: ["settled"],
  closed: [],
};

export interface Round {
  readonly round: string;
  readonly session: string;
  readonly request: string;
  readonly bet: string;
  readonly step: Step;
  /** What was picked, and what it pays in minor units. */
  readonly picked?: { readonly recorded: RecordedRound; readonly win: string };
  readonly end?: { readonly as: End; readonly balance: string };
}

export const isOpen = (round: Round | undefined) =>
  round !== undefined && !round.end;

/** What the player is told about a round. */
export function answerOf(round: Round): RoundAnswer {
  const { request: requestId, bet, picked, end } = round;
  if (!end) return { outcome: "pending", requestId, bet };
  const closed = { requestId, bet, balance: end.balance };
  if (end.as !== "settled") return { outcome: end.as, ...closed };
  if (!picked) throw new Error(`"${round.round}" has nothing picked.`);
  return { outcome: "settled", ...closed, round: picked.recorded };
}

function pick(round: Round, recorded: RecordedRound): Round {
  const win = toMinorUnits(recorded.total, round.bet, recorded.wager);
  if (win === undefined) {
    throw new Error(`A bet of ${round.bet} leaves a fraction of the win.`);
  }
  const picked = { ...round, picked: { recorded, win } };
  // Checked as the answer it leads to, while the pick can still fail.
  const end = { as: "settled", balance: "0" } as const;
  mustPass("The picked round", checkRoundAnswer(answerOf({ ...picked, end })));
  return picked;
}

/** Every round, as the records say. */
export interface Rounds {
  /** The round that a session's request opened. */
  asked(session: string, request: string): Round | undefined;
  last(session: string): Round | undefined;
  unfinished(): readonly Round[];
  /** Records a step. Rejects, and records nothing, when it may not come next. */
  add(said: Readonly<Record<string, unknown>>): Promise<Round>;
}

export function readRounds(storage: Storage): Rounds {
  const rounds = new Map<string, Round>();
  const requests = new Map<string, string>();
  const lasts = new Map<string, string>();
  const asked = (session: string, request: string) =>
    rounds.get(requests.get(`${session} ${request}`) ?? "");
  const last = (session: string) => rounds.get(lasts.get(session) ?? "");

  const afterRecord = (record: StepRecord): Round => {
    if (record.step === "opened") {
      const { round, session, request, bet, step } = record;
      const before = last(session);
      if (rounds.has(round) || asked(session, request) || isOpen(before)) {
        throw new Error(`"${round}" cannot be opened.`);
      }
      return { round, session, request, bet, step };
    }
    const before = rounds.get(record.round);
    if (!before) throw new Error(`There is no round "${record.round}".`);
    const next = record.step === "closed" ? record.as : record.step;
    if (!follows[before.step].includes(next)) {
      throw new Error(
        `A round that is ${before.end?.as ?? before.step} cannot be ${next}.`,
      );
    }
    const after = { ...before, step: record.step };
    if (record.step === "closed") {
      return { ...after, end: { as: record.as, balance: record.balance } };
    }
    return record.step === "picked" ? pick(after, record.recorded) : after;
  };
  const enter = (round: Round) => {
    rounds.set(round.round, round);
    requests.set(`${round.session} ${round.request}`, round.round);
    lasts.set(round.session, round.round);
    return round;
  };

  for (const { line, record } of recordsOf(storage, module, recordSchema)) {
    try {
      enter(afterRecord(record));
    } catch (cause) {
      throw new Error(`Record ${line}, from ${module}, cannot come here.`, {
        cause,
      });
    }
  }

  return {
    asked,
    last,
    unfinished: () => [...rounds.values()].filter(isOpen),
    async add(said) {
      const record = recordSchema.parse({ module, version: 1, ...said });
      const round = afterRecord(record);
      await storage.append(record);
      return enter(round);
    },
  };
}
