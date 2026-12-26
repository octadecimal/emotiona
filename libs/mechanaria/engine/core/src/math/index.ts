import { z } from "zod";
import { check, type Checked } from "../contract/index.ts";
import { eventKindSchema } from "../wire/round.ts";

/**
 * What the core knows of a math package, in place of the package itself. The backend
 * derives it, and the game check compares a game document and its scene with it.
 */
export const mathFactsSchema = z
  .strictObject({
    identity: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .describe("The `mathHash` in the package's manifest."),
    symbols: z.array(z.string().min(1)).min(1),
    grid: z.strictObject({
      reels: z.int().positive(),
      rows: z.int().positive(),
    }),
    modes: z
      .array(z.string().min(1))
      .min(1)
      .describe("The mode ids, as in `base`."),
    events: z
      .array(eventKindSchema)
      .min(1)
      .describe("The kinds of event that occur in the package's rounds."),
  })
  .meta({ title: "Math facts" });
export type MathFacts = z.infer<typeof mathFactsSchema>;

export function checkMathFacts(json: unknown): Checked<MathFacts> {
  return check(mathFactsSchema, json);
}
