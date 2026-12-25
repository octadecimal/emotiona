const MAX_GAME_TITLE_UNITS = 512;

export function validGameTitle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_GAME_TITLE_UNITS &&
    !/[\uD800-\uDFFF]/u.test(value)
  );
}

export function validGameId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  );
}
