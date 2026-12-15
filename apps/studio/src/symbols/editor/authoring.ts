import {
  compareFractions,
  parseDecimalUnits,
  parseFraction,
  SymbolContractError,
} from "../index";
import type { SymbolDraft, SymbolModel } from "../index";
import type { SymbolEditorForecast } from "./projection";

export const art = [
  ["cherry", "🍒"],
  ["lemon", "🍋"],
  ["plum", "🟣"],
  ["bell", "🔔"],
  ["star", "⭐"],
  ["diamond", "💎"],
] as const;

export function symbolArt(id: string) {
  return art.find(([name]) => name === id)?.[1] ?? "◇";
}

export function provesEveryGridPays(model: SymbolModel) {
  if (model.rules.mode !== "any") return false;
  const cells = model.columns * model.rows;
  const losingCapacity = model.symbols.reduce(
    (count, { tiers }) => count + (tiers[0] ? tiers[0].count - 1 : cells),
    0,
  );
  return losingCapacity < cells;
}

export function exactOrder(a: string, b: string) {
  try {
    return compareFractions(parseFraction(a), parseFraction(b));
  } catch (error) {
    if (error instanceof SymbolContractError) return a.localeCompare(b);
    throw error;
  }
}

export function explicitCounts(
  forecast: SymbolEditorForecast,
  prior: readonly { key: string; count: string }[],
) {
  const previous = new Map(prior.map(({ key, count }) => [key, count]));
  return forecast.odds
    .map(({ key }) => ({ key, count: previous.get(key) ?? "0" }))
    .sort((a, b) => exactOrder(a.key, b.key));
}

export function quotaChanges(
  draft: SymbolDraft,
  forecast: SymbolEditorForecast,
) {
  if (draft.quotas.mode === "fitted")
    return { added: [], removed: [], duplicate: false };
  const currentKeys = new Set(forecast.odds.map(({ key }) => key));
  const authoredKeys = new Set(draft.quotas.counts.map(({ key }) => key));
  return {
    added: [...currentKeys].filter((key) => !authoredKeys.has(key)),
    removed: [...authoredKeys].filter((key) => !currentKeys.has(key)),
    duplicate: authoredKeys.size !== draft.quotas.counts.length,
  };
}

export function rawUnits(
  value: string,
  places: number,
  max: number,
  separator: "." | "," = ".",
) {
  try {
    return {
      value: parseDecimalUnits(value, places, max, separator),
      issue: "",
    };
  } catch (error) {
    if (error instanceof SymbolContractError)
      return { value: null, issue: error.message };
    throw error;
  }
}

export function authoringIssues(draft: SymbolDraft, separator: "." | ",") {
  const issues = new Map<string, string>();
  const setIssue = (path: string, issue: string) => {
    if (issue) issues.set(path, issue);
  };
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const { columns, rows } = draft.paylines.dimensions;
  const maximum = draft.mode === "lines" ? columns : columns * rows;
  draft.symbols.forEach((symbol, index) => {
    const path = `/model/symbols/${index}`;
    if (
      !/^[a-z0-9][a-z0-9_-]{0,31}$/iu.test(symbol.id) ||
      seenIds.has(symbol.id)
    )
      setIssue(path + "/id", "Use a valid, unique symbol ID.");
    seenIds.add(symbol.id);
    if (
      !symbol.name ||
      symbol.name.trim() !== symbol.name ||
      [...symbol.name].length > 64 ||
      seenNames.has(symbol.name)
    )
      setIssue(
        path + "/name",
        "Enter a unique name of 1–64 characters without surrounding spaces.",
      );
    seenNames.add(symbol.name);
    const weight = rawUnits(symbol.weight, 0, 10000);
    setIssue(
      path + "/weight",
      weight.issue || (weight.value === 0 ? "Weight must be at least 1." : ""),
    );
    let lastCount = 2;
    let lastAward = 0;
    symbol.tiers[draft.mode].forEach((tier, tierIndex) => {
      const tierPath = `${path}/tiers/${tierIndex}`;
      const count = rawUnits(tier.count, 0, 40);
      const award = rawUnits(tier.award, 2, 100_000_000, separator);
      setIssue(
        tierPath + "/count",
        count.issue ||
          (count.value !== null &&
          (count.value <= lastCount || count.value > maximum)
            ? `Increase minimum counts from 3 through ${maximum}.`
            : ""),
      );
      setIssue(
        tierPath + "/award",
        award.issue ||
          (award.value === 0
            ? "Enter an award greater than zero."
            : award.value !== null && award.value < lastAward
              ? "Awards cannot decrease as counts increase."
              : ""),
      );
      if (count.value !== null) lastCount = count.value;
      if (award.value !== null) lastAward = award.value;
    });
  });
  for (const [path, text, places, maximum] of [
    ["/seed", draft.seed, 0, 0xffffffff],
    ["/budget", draft.budget, 0, 500_000],
    ["/poolSize", draft.poolSize, 0, 500_000],
    ["/rtpMicros", draft.rtp, 6, 15_000_000_000],
    ["/hitMicros", draft.hitRate, 6, 100_000_000],
  ] as const) {
    const value = rawUnits(text, places, maximum, places ? separator : ".");
    setIssue(
      path,
      value.issue ||
        (path === "/poolSize" && value.value === 0
          ? "Request at least one seed."
          : ""),
    );
  }
  return issues;
}
