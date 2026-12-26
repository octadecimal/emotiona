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
  const unreadable = unreadableParts(json);
  if (unreadable.length > 0) return { ok: false, problems: unreadable };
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

/** How many steps down a list or an object may be. */
const deepest = 200;

/**
 * What Zod cannot report. It drops a key that is called `__proto__` without a word, and
 * very deep nesting overflows its stack.
 */
function unreadableParts(
  json: unknown,
  path: readonly string[] = [],
): Problem[] {
  if (typeof json !== "object" || json === null) return [];
  if (path.length >= deepest) {
    const message = "This is nested too deeply.";
    return [{ rule: "schema", at: path.join("/"), message }];
  }
  return Object.entries(json).flatMap(([key, value]) => {
    const here = [...path, key];
    const message = "JavaScript loses a key with this name.";
    return key === "__proto__"
      ? [{ rule: "schema" as const, at: here.join("/"), message }]
      : unreadableParts(value, here);
  });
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
