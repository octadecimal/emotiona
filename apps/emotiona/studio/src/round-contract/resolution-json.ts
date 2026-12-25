const MAX_BYTES = 256 * 1024;
const MAX_BYTES_V8 = 1024 * 1024;

export const linesLimits = {
  modes: 32,
  symbols: 128,
  strips: 8,
  independentWeights: 128,
  stops: 4096,
  rows: 8,
  lines: 1024,
  awards: 1024,
  amount: 31,
  rules: 8,
  patterns: 32,
  pattern: 64,
  wilds: 128,
  multipliers: 128,
  excludes: 128,
  actions: 8,
  refill: 128,
  values: 8,
  features: 8,
  heights: 8,
  inactive: 64,
  from: 8,
} as const;

export function requireValue(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}

// JSON.parse alone erases duplicate keys and integer spelling. Read the bounded
// structure before returning any values to the schema reader.
export function readDraftJson(text: string, maxBytes = MAX_BYTES_V8): unknown {
  requireValue(
    text.length <= maxBytes &&
      new TextEncoder().encode(text).length <= maxBytes,
    "draft exceeds byte limit",
  );
  // Frame strings here and let JSON.parse check escapes and control characters.
  const tokens =
    /[ \t\n\r]*("(?:[^"\\]|\\[\s\S])*"|0|[1-9][0-9]*|null|true|false|[{}[\]:,])/uy;
  let position = 0;

  function next(): string {
    tokens.lastIndex = position;
    const match = tokens.exec(text);
    const token = match?.[1];
    requireValue(token !== undefined, "invalid resolution JSON");
    position = tokens.lastIndex;
    return token;
  }

  function string(token: string): string {
    requireValue(token.startsWith('"'), "expected JSON string");
    const value: unknown = JSON.parse(token);
    requireValue(
      typeof value === "string" && !/\p{Surrogate}/u.test(value),
      "invalid Unicode string",
    );
    return value;
  }

  function readObject(depth: number, field: string): Record<string, unknown> {
    const result = Object.create(null) as Record<string, unknown>;
    let token = next();
    if (token === "}") return result;
    const max = depth === 1 ? 16 : field === "rule" ? 11 : 10;
    for (let count = 0; count < max; count++) {
      const key = string(token);
      requireValue(!Object.hasOwn(result, key), "duplicate JSON key");
      requireValue(next() === ":", "expected colon");
      result[key] = readValue(next(), depth, key);
      token = next();
      if (token === "}") return result;
      requireValue(token === ",", "expected object separator");
      token = next();
    }
    throw new Error("object exceeds resolution limit");
  }

  function readArray(depth: number, field: string): unknown[] {
    const result: unknown[] = [];
    const max = Object.hasOwn(linesLimits, field)
      ? linesLimits[field as keyof typeof linesLimits]
      : linesLimits.stops;
    let token = next();
    if (token === "]") return result;
    const item =
      field === "strips"
        ? "stops"
        : field === "rules"
          ? "rule"
          : field === "patterns"
            ? "pattern"
            : "";
    while (result.length < max) {
      result.push(readValue(token, depth, item));
      token = next();
      if (token === "]") return result;
      requireValue(token === ",", "expected array separator");
      token = next();
    }
    throw new Error("array exceeds resolution limit");
  }

  function readValue(token: string, depth: number, field: string): unknown {
    requireValue(depth < 12, "draft exceeds nesting limit");
    if (token === "{") return readObject(depth + 1, field);
    if (token === "[") return readArray(depth + 1, field);
    if (token === "null") return null;
    if (token === "true" || token === "false") return token === "true";
    if (token.startsWith('"')) return string(token);
    const value = Number(token);
    requireValue(
      Number.isInteger(value) && value <= 0xffff_ffff,
      "invalid unsigned integer",
    );
    return value;
  }

  const value = readValue(next(), 0, "");
  requireValue(
    /^[ \t\n\r]*$/u.test(text.slice(position)),
    "trailing JSON data",
  );
  if (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).evaluatorVersion !== 8
  ) {
    requireValue(
      text.length <= MAX_BYTES &&
        new TextEncoder().encode(text).length <= MAX_BYTES,
      "draft exceeds byte limit",
    );
  }
  return value;
}
