// Temporary: each event's words and icon, as the Round view has them. Delete this file
// once `editing/round` exports the words and the parts library the icons.
import type { IconName } from "mechanaria-studio-parts/icon";

const events: Readonly<
  Record<string, readonly [name: string, icon: IconName]>
> = {
  "round-started": ["round started", "bolt"],
  "spin-started": ["spin started", "loop"],
  drawn: ["stop drawn", "target"],
  "grid-revealed": ["grid revealed", "el-reels"],
  "win-rules-evaluated": ["wins evaluated", "first"],
  "award-applied": ["award applied", "plus"],
  "round-completed": ["round completed", "check"],
};

/** An event of an unknown kind has its own name and a plain icon. */
export function eventLook(kind: string) {
  const [name, icon] = events[kind] ?? [kind, "dash" as const];
  return { name, icon };
}
