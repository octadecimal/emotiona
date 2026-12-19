import { maxCellWeight } from "../round-contract/independent";
import type { LinesDraft } from "./lines-draft";

export type ReelSource = "cyclic" | "independent";
export type CellWeights = readonly (readonly [string, number])[];

type Symbols = Pick<LinesDraft, "symbols">;

export function decodeReelSource(input: unknown): ReelSource {
  if (input === undefined || input === "cyclic") return "cyclic";
  if (input === "independent") return input;
  throw new Error("Choose a supported reel source.");
}

export function decodeCellWeights(
  input: unknown,
  { symbols }: Symbols,
): CellWeights {
  const entries = input ?? [];
  if (!Array.isArray(entries) || entries.length > symbols.length)
    throw new Error("Choose at most one independent weight per symbol.");
  const seen = new Set<string>();
  const weights = new Map(
    Array.from(entries, (entry): readonly [string, number] => {
      if (!Array.isArray(entry) || entry.length !== 2)
        throw new Error("Enter a symbol and its independent weight.");
      const id: unknown = entry[0];
      const weight: unknown = entry[1];
      if (
        typeof id !== "string" ||
        seen.has(id) ||
        !symbols.some((symbol) => symbol.id === id && symbol.enabled) ||
        typeof weight !== "number" ||
        !Number.isInteger(weight) ||
        weight < 0 ||
        weight > maxCellWeight
      )
        throw new Error(
          "Enter unique enabled symbols with independent weights from 0 to 60.",
        );
      seen.add(id);
      return [id, weight];
    }),
  );
  return symbols
    .filter(({ enabled }) => enabled)
    .map(({ id, weight }) => [id, weights.get(id) ?? weight.value]);
}

export function cellWeightRows(value: LinesDraft): CellWeights {
  const weights = new Map(value.cellWeights);
  return value.symbols
    .filter(({ enabled }) => enabled)
    .map(({ id, weight }) => [id, weights.get(id) ?? weight.value]);
}
