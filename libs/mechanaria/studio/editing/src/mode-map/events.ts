// Temporary: each event in words, as the Round view has them. Delete this file once
// `editing/round` exports `eventWords`.
import { own } from "mechanaria-engine-core/document";

const words: Readonly<Record<string, string>> = {
  "round-started": "round started",
  "spin-started": "spin started",
  drawn: "stop drawn",
  "grid-revealed": "grid revealed",
  "win-rules-evaluated": "wins evaluated",
  "award-applied": "award applied",
  "round-completed": "round completed",
};

/** An event of an unknown kind has its own name. */
export function eventName(kind: string): string {
  return own(words, kind) ?? kind;
}
