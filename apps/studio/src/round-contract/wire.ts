const MAX_AMOUNT = 18_446_744_073_709_551_615n;

export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function object(
  value: unknown,
  fields: string,
): Record<string, unknown> {
  ensure(
    typeof value === "object" && value !== null && !Array.isArray(value),
    "expected object",
  );
  const entries = Object.keys(value);
  const expected = fields.split(" ");
  ensure(
    entries.length === expected.length &&
      entries.every((key) => expected.includes(key)),
    "unexpected or missing field",
  );
  return value as Record<string, unknown>;
}

export function array<T>(
  value: unknown,
  read: (item: unknown) => T,
  size?: number,
): T[] {
  ensure(
    Array.isArray(value) && (size === undefined || value.length === size),
    "invalid array",
  );
  return Array.from(value, read);
}

export function version(value: unknown): 1 {
  ensure(value === 1, "unsupported version");
  return value;
}

export function id(value: unknown): string {
  ensure(typeof value === "string" && value !== "", "invalid ID");
  return value;
}

export function index(value: unknown): number {
  ensure(
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
    "invalid index",
  );
  return value;
}

export function amount(value: unknown): bigint {
  ensure(
    typeof value === "string" &&
      value.length <= 20 &&
      /^(0|[1-9][0-9]*)$/.test(value),
    "invalid amount",
  );
  const parsed = BigInt(value);
  ensure(parsed <= MAX_AMOUNT, "invalid amount");
  return parsed;
}
