export type ReelStrips = readonly (readonly string[])[];

export type ReelEdit = { reel: number; index: number } & (
  | { type: "move"; to: number }
  | { type: "insert" | "replace"; symbol: string }
  | { type: "delete" }
);

export function wrapStop(index: number, length: number): number {
  return ((index % length) + length) % length;
}

export function applyReelEdit(
  strips: ReelStrips,
  rows: number,
  edit: ReelEdit,
): ReelStrips {
  const strip = strips[edit.reel];
  const current = strip?.[edit.index];
  if (!strip || current === undefined) return strips;

  const next = [...strip];
  switch (edit.type) {
    case "move": {
      if (strip[edit.to] === undefined) return strips;
      const first = Math.min(edit.index, edit.to);
      const last = Math.max(edit.index, edit.to);
      if (strip.slice(first, last + 1).every((symbol) => symbol === current)) {
        return strips;
      }
      next.splice(edit.index, 1);
      next.splice(edit.to, 0, current);
      break;
    }
    case "insert":
      next.splice(edit.index + 1, 0, edit.symbol);
      break;
    case "replace":
      if (edit.symbol === current) return strips;
      next[edit.index] = edit.symbol;
      break;
    case "delete":
      if (strip.length <= rows) return strips;
      next.splice(edit.index, 1);
      break;
  }

  return strips.map((reel, index) => (index === edit.reel ? next : reel));
}
