import type { z } from "zod";

/** Why a document is refused. */
export interface Problem {
  /** `schema`, or the number of a rule in schemas/RULES.md. */
  readonly rule: "schema" | number;
  /** Where, as in `triggers/spin/finishes`. */
  readonly at: string;
  readonly message: string;
}

export type Checked<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** Checks a value against its schema, then against the rules a schema cannot express. */
export function check<Schema extends z.ZodType>(
  schema: Schema,
  json: unknown,
  rules: (value: z.output<Schema>) => readonly Problem[] = () => [],
): Checked<z.output<Schema>> {
  const parsed = schema.safeParse(json);
  const problems = parsed.success
    ? rules(parsed.data)
    : parsed.error.issues.map(({ path, message }): Problem => ({
        rule: "schema",
        at: path.join("/"),
        message,
      }));
  return parsed.success && problems.length === 0
    ? { ok: true, value: parsed.data }
    : { ok: false, problems };
}

/** For data that ships with the code, where a problem is a mistake in the library. */
export function mustPass<Value>(what: string, checked: Checked<Value>): Value {
  if (checked.ok) return checked.value;
  throw new Error(
    [
      `${what} is not valid.`,
      ...checked.problems.map(
        ({ rule, at, message }) =>
          `${at || "the document"}: ${message} (${rule === "schema" ? "schema" : `rule ${rule}`})`,
      ),
    ].join("\n"),
  );
}
