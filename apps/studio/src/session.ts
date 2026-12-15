export interface SessionGame {
  readonly id: string;
  readonly kind: "personal" | "example" | "sample";
  readonly name: string;
}

export function createSessionGame(
  kind: SessionGame["kind"],
  name: string,
): SessionGame {
  return { id: crypto.randomUUID(), kind, name };
}
