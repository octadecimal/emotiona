import { z } from "zod";

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

export const jsonSchema: z.ZodType<Json> = z.json();

/** The name of a trigger, event, setting, child and so on, as in `countUpTime`. */
export const nameSchema = z.string().regex(/^[a-z][A-Za-z0-9]*$/);

/** A model field, as in `shown.win`. */
export const fieldNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/);

/** The name of a module or group library, as in `mechanaria-reels-frontend`. */
export const libraryNameSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** One exact version. A range is never allowed. */
export const versionSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/);

/** The kind of a recorded event, exactly as the math writes it, as in `grid-revealed`. */
export const roundEventSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export const soundIdSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** Scenaria makes these ids, so any text will do. */
export const sceneIdSchema = z.string().min(1);

export const valueTypeSchema = z
  .enum([
    "boolean",
    "number",
    "text",
    "money",
    "data",
    "scene",
    "element",
    "sound",
  ])
  .describe(
    "`money` is an amount in whole minor units. `data` is any JSON, such as a grid. `scene`, `element` and `sound` name one of the game's.",
  );
export type ValueType = z.infer<typeof valueTypeSchema>;

/** What a trigger, an event or a read is given, by name. */
export const parametersSchema = z
  .record(
    nameSchema,
    z.strictObject({
      type: valueTypeSchema,
      about: z.string().optional(),
      optional: z.boolean().default(false),
    }),
  )
  .default({});
export type Parameters = z.infer<typeof parametersSchema>;

export const fieldsSchema = z
  .record(
    fieldNameSchema,
    z.strictObject({
      type: valueTypeSchema,
      about: z.string().optional(),
      start: jsonSchema.describe("The value before anything sets it."),
    }),
  )
  .default({});
/** Model fields, by name. */
export type Fields = z.infer<typeof fieldsSchema>;

export const soundSchema = z.strictObject({
  title: z.string().min(1),
  kind: z.enum(["music", "ambience", "effect"]),
  loops: z.boolean().default(false),
  volume: z.number().min(0).max(1).default(1),
});
export type Sound = z.infer<typeof soundSchema>;
