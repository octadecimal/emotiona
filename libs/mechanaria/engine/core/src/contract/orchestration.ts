import { z } from "zod";
import {
  fieldNameSchema,
  jsonSchema,
  nameSchema,
  roundEventSchema,
} from "./values.ts";

/** A child, a child that a group exposes, a system, or `self` in a descriptor. */
export const targetSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/)
  .describe(
    "A child such as `reelSet`, a child that a group exposes whole such as `winPresentation.counter`, a system such as `audio`, or `self` for the module in its own descriptor.",
  );

export const valueSchema = z
  .union([
    z.strictObject({ value: jsonSchema }),
    z.strictObject({
      from: z.string().regex(/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_-]+)*$/),
    }),
  ])
  .describe(
    "Either a fixed value, or a path. A path starts with a model field, `event` for what started the orchestration, `claimed` for the events it claims, or the item of a `for-each`. `count` after a list is its length. Amounts inside a recorded event are in minor units here, like all money in the model.",
  )
  .meta({ id: "Value" });
export type Value = z.infer<typeof valueSchema>;

export const conditionSchema = z
  .strictObject({
    left: valueSchema,
    is: z.enum(["equal", "not-equal", "above", "at-least", "below", "at-most"]),
    right: valueSchema,
  })
  .describe(
    "`equal` compares any JSON. The ordered ones compare numbers, and strings of digits by their amount.",
  )
  .meta({ id: "Condition" });
export type Condition = z.infer<typeof conditionSchema>;

const callSchema = z.strictObject({
  block: z.literal("call"),
  target: targetSchema,
  trigger: nameSchema,
  with: z.record(nameSchema, valueSchema).default({}),
  wait: z
    .boolean()
    .default(true)
    .describe("Wait for the event that finishes the trigger, or go on."),
  into: fieldNameSchema
    .optional()
    .describe(
      "The model field that receives what the finishing event carries.",
    ),
});

const waitForEventSchema = z.strictObject({
  block: z.literal("wait-for-event"),
  target: targetSchema,
  event: nameSchema,
  into: fieldNameSchema
    .optional()
    .describe("The model field that receives what the event carries."),
});

const waitForTimeSchema = z.strictObject({
  block: z.literal("wait-for-time"),
  ms: z.number().min(0),
});

const setSchema = z.strictObject({
  block: z.literal("set"),
  field: fieldNameSchema,
  to: valueSchema,
});

const runSchema = z.strictObject({
  block: z.literal("run"),
  orchestration: nameSchema.describe("One of the same group."),
});

const sequenceSchema = z.strictObject({
  block: z.literal("sequence"),
  get do() {
    return blocksSchema;
  },
});

const togetherSchema = z.strictObject({
  block: z.literal("together"),
  get do() {
    return blocksSchema.describe("Each block is one branch.");
  },
});

const firstOfSchema = z.strictObject({
  block: z.literal("first-of"),
  get do() {
    return blocksSchema.describe(
      "Each block is one branch. The first to finish cancels the rest.",
    );
  },
});

const ifSchema = z.strictObject({
  block: z.literal("if"),
  condition: conditionSchema,
  get then() {
    return blocksSchema;
  },
  get else() {
    return blocksSchema.optional();
  },
});

const forEachSchema = z.strictObject({
  block: z.literal("for-each"),
  item: nameSchema,
  in: valueSchema,
  get do() {
    return blocksSchema;
  },
});

export const blockSchema = z
  .discriminatedUnion("block", [
    callSchema,
    waitForEventSchema,
    waitForTimeSchema,
    setSchema,
    runSchema,
    sequenceSchema,
    togetherSchema,
    firstOfSchema,
    ifSchema,
    forEachSchema,
  ])
  .meta({ id: "Block" });
export type Block = z.infer<typeof blockSchema>;

const blocksSchema = z.array(blockSchema).min(1);

const roundStartSchema = z.strictObject({
  round: roundEventSchema.describe("A kind of event that the math records."),
  claims: z
    .array(roundEventSchema)
    .min(1)
    .optional()
    .describe(
      "The events of these kinds that follow directly are presented here too, so their own answers do not run.",
    ),
});

const startSchema = z.union([
  roundStartSchema,
  z.strictObject({ target: targetSchema, event: nameSchema }),
  z.strictObject({
    trigger: nameSchema.describe("One of the group's own triggers."),
  }),
]);
export type Start = z.infer<typeof startSchema>;

const title = z.string().min(1);

export const orchestrationSchema = z
  .union([
    z.strictObject({
      title,
      on: startSchema
        .optional()
        .describe(
          "What starts it. Without this, only a `run` block starts it.",
        ),
      phase: z.enum(["before", "main", "after"]).default("main"),
      do: blocksSchema,
    }),
    z
      .strictObject({
        title,
        on: z.strictObject({ round: roundEventSchema }),
        nothing: z.literal(true),
      })
      .describe("The recorded event is answered with nothing, on purpose."),
  ])
  .meta({ id: "Orchestration" });
export type Orchestration = z.infer<typeof orchestrationSchema>;

export const orchestrationsSchema = z
  .record(nameSchema, orchestrationSchema)
  .default({});
