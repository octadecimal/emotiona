import { z } from "zod";
import { betSchema, moneySchema } from "./amounts.ts";

/** The kinds of event that a round may hold. */
export const eventKinds = [
  "round-started",
  "spin-started",
  "drawn",
  "grid-revealed",
  "win-rules-evaluated",
  "award-applied",
  "round-completed",
] as const;
export const eventKindSchema = z.enum(eventKinds).meta({ id: "EventKind" });
export type EventKind = z.infer<typeof eventKindSchema>;

/** A recorded amount: millionths of the wager on the wire, minor units in the model. */
const amount = moneySchema;
const id = z.string().min(1);
const index = z.int().nonnegative();
const position = z.tuple([index, index]).describe("The reel, then the row.");

const candidate = z
  .strictObject({
    id,
    ruleId: id,
    lineId: id.nullable(),
    symbolId: id,
    positions: z.array(position),
    base: amount,
    bonuses: z.array(z.strictObject({ position, factor: z.int().positive() })),
    multiplier: moneySchema.describe("A plain factor, not an amount."),
    amount,
    disposition: z
      .enum([
        "accepted",
        "duplicate",
        "stable-tie",
        "lower-award",
        "exclusive",
        "overlap",
        "other-rule",
      ])
      .describe("Only an `accepted` candidate is a win."),
  })
  .meta({ id: "Candidate" });
export type Candidate = z.infer<typeof candidate>;

const payloadSchema = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({ kind: z.literal("round-started") }),
    z.strictObject({ kind: z.literal("spin-started") }),
    z.strictObject({
      kind: z.literal("drawn"),
      id,
      bound: index,
      value: index,
      rejected: index,
    }),
    z.strictObject({
      kind: z.literal("grid-revealed"),
      stops: z.array(index),
      columns: z
        .array(z.array(id.nullable()))
        .describe("The symbols of each reel, from the top."),
    }),
    z.strictObject({
      kind: z.literal("win-rules-evaluated"),
      candidates: z.array(candidate),
    }),
    z.strictObject({
      kind: z.literal("award-applied"),
      id,
      requested: amount,
    }),
    z.strictObject({
      kind: z.literal("round-completed"),
      reason: z.enum(["finished", "hard-cap"]),
    }),
  ],
  {
    error: ({ code, input }) =>
      code === "invalid_union"
        ? `The event kind ${JSON.stringify((input as { kind?: unknown }).kind)} is not carried. A round holds ${eventKinds.slice(0, -1).join(", ")} and ${eventKinds.at(-1)}.`
        : undefined,
  },
);

export const recordedEventSchema = z
  .strictObject({
    sequence: index,
    modePath: z.array(id).min(1),
    delta: amount,
    runningTotal: amount,
    payload: payloadSchema,
  })
  .meta({ id: "RecordedEvent" });
export type RecordedEvent = z.infer<typeof recordedEventSchema>;

/** One round, exactly as the math package records it. */
export const recordedRoundSchema = z
  .strictObject({
    version: z.literal(1),
    streamVersion: z.literal(1),
    evaluatorVersion: z.literal(4),
    snapshotId: z.string().regex(/^[0-9a-f]{64}$/),
    seed: z.array(z.int().min(0).max(255)).length(32),
    wager: betSchema,
    rules: z.strictObject({
      cap: amount.nullable(),
      stepLimit: z.int().positive(),
    }),
    total: amount,
    events: z.array(recordedEventSchema).min(2),
  })
  .meta({ id: "RecordedRound", title: "Recorded round" });
export type RecordedRound = z.infer<typeof recordedRoundSchema>;
