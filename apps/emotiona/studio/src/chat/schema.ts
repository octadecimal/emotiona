// A reader for the few JSON schema keywords the chat contract uses: type,
// properties, required, additionalProperties, items, enum, anyOf and $ref.

export type Schema = Readonly<Record<string, unknown>>;

const tags = ["kind", "goal", "status", "source"];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasType(type: unknown, value: unknown) {
  switch (type) {
    case "object":
      return record(value);
    case "array":
      return Array.isArray(value);
    case "integer":
      return Number.isInteger(value);
    case "number":
      return Number.isFinite(value);
    case "null":
      return value === null;
    default:
      return typeof value === type;
  }
}

/** The first place where a value differs from the schema, or null. */
export function mismatch(root: Schema, value: unknown): string | null {
  const defs = (root.$defs ?? {}) as Record<string, Schema>;
  const resolve = (schema: Schema): Schema => {
    if (typeof schema.$ref !== "string") return schema;
    const target = defs[schema.$ref.replace("#/$defs/", "")];
    if (!target) throw new Error(`Unknown schema reference ${schema.$ref}.`);
    return resolve(target);
  };
  // The choice a value names, such as its kind, gives the useful message.
  const named = (schema: Schema, input: unknown): boolean => {
    const { anyOf, properties } = resolve(schema) as {
      anyOf?: readonly Schema[];
      properties?: Record<string, { enum?: readonly unknown[] }>;
    };
    if (anyOf) return anyOf.some((choice) => named(choice, input));
    return (
      record(input) &&
      tags.some((tag) => properties?.[tag]?.enum?.includes(input[tag]))
    );
  };
  const visit = (node: Schema, input: unknown, path: string): string | null => {
    const schema = resolve(node);
    const choices = schema.anyOf as readonly Schema[] | undefined;
    if (choices) {
      if (choices.some((choice) => visit(choice, input, path) === null))
        return null;
      const meant = choices.find((choice) => named(choice, input));
      return meant ? visit(meant, input, path) : `${path} has no allowed form.`;
    }
    if (!hasType(schema.type, input))
      return `${path} must be of type ${String(schema.type)}.`;
    const options = schema.enum as readonly unknown[] | undefined;
    if (options && !options.includes(input))
      return `${path} is not an allowed value.`;
    if (Array.isArray(input)) {
      for (const [index, item] of input.entries()) {
        const found = visit(schema.items as Schema, item, `${path}[${index}]`);
        if (found) return found;
      }
    } else if (record(input)) {
      const properties = schema.properties as Record<string, Schema>;
      for (const key of schema.required as readonly string[])
        if (!Object.hasOwn(input, key)) return `${path}.${key} is missing.`;
      for (const [key, item] of Object.entries(input)) {
        const child = Object.hasOwn(properties, key)
          ? properties[key]
          : undefined;
        if (!child) return `${path} has an unexpected field.`;
        const found = visit(child, item, `${path}.${key}`);
        if (found) return found;
      }
    }
    return null;
  };
  return visit(root, value, "$");
}
