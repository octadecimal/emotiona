import {
  nameSchema,
  referenceTargetSchema,
  type ReferenceTarget,
} from "mechanaria-engine-core/contract";
import { z } from "zod";

export interface Address {
  /** The link's place in the document, as in `frontend/children/reelSet`. */
  readonly link: string;
  /** The name that the link writes, as in `speed` or `reels.root`. */
  readonly name: string;
}

/** Only undo gives it, to put a removed entry back where it was. */
export interface Position {
  /** The entry it stood in front of. Missing when it was the last. */
  readonly before?: string;
  /** The same for `settings` or `references` itself, when that was removed too. */
  readonly listBefore?: string;
}

/** One change to the game document. */
export type Command =
  | {
      readonly command: "set-setting";
      readonly at: Address;
      readonly value: string | number | boolean;
      readonly position?: Position;
    }
  | { readonly command: "clear-setting"; readonly at: Address }
  | {
      readonly command: "set-reference";
      readonly at: Address;
      readonly target: ReferenceTarget;
      readonly position?: Position;
    }
  | { readonly command: "clear-reference"; readonly at: Address };

// The studio shows the frontend's graph only. A group of the game's own holds more links.
const linkPlace =
  /^frontend\/children\/[a-z][A-Za-z0-9]*(\/group\/children\/[a-z][A-Za-z0-9]*)*$/;

const at = z.strictObject({
  link: z.string().regex(linkPlace),
  name: z
    .string()
    .refine((name) =>
      name.split(".").every((part) => nameSchema.safeParse(part).success),
    ),
});

const position = z.exactOptional(
  z.strictObject({
    before: z.exactOptional(z.string().min(1)),
    listBefore: z.exactOptional(z.string().min(1)),
  }),
);

export const commandSchema: z.ZodType<Command> = z.discriminatedUnion(
  "command",
  [
    z.strictObject({
      command: z.literal("set-setting"),
      at,
      value: z.union([z.string(), z.number(), z.boolean()]),
      position,
    }),
    z.strictObject({ command: z.literal("clear-setting"), at }),
    z.strictObject({
      command: z.literal("set-reference"),
      at,
      target: referenceTargetSchema,
      position,
    }),
    z.strictObject({ command: z.literal("clear-reference"), at }),
  ],
);
