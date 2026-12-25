import type { LinesDraft } from "../model/lines-draft";
import { formatAmount } from "../round-player/frame";

export function symbolPays(draft: LinesDraft, symbolId: string) {
  function linePays(minimum: number) {
    return draft.awards
      .filter((award) => award.symbolId === symbolId && award.count >= minimum)
      .map(({ count, multiplier }) => ({ count, pay: `${multiplier}×` }));
  }

  if (!draft.winRules) {
    const pays = linePays(1);
    return pays.length ? [{ rule: undefined, pays }] : [];
  }

  return draft.winRules.rules.flatMap((rule) => {
    if (rule.symbols.length > 0 && !rule.symbols.includes(symbolId)) return [];
    const pays =
      rule.kind === "line"
        ? linePays(rule.minimum)
        : rule.awards
            .filter(({ count }) => count >= rule.minimum)
            .map(({ count, amount }) => ({
              count,
              pay: `${formatAmount(BigInt(amount))}${rule.kind === "ways" ? " per way" : ""}`,
            }));
    return pays.length ? [{ rule, pays }] : [];
  });
}

export function symbolPaySummary(
  draft: LinesDraft,
  symbolId: string,
  reels: number,
) {
  const groups = symbolPays(draft, symbolId);
  if (groups.length > 1) return "See pays";
  const group = groups[0];
  if (!group) return undefined;
  if (!group.rule || group.rule.kind === "line") {
    const pay = group.pays.find(({ count }) => count === reels)?.pay;
    return pay ?? "See pays";
  }
  const highest = group.pays.reduce((best, entry) =>
    entry.count > best.count ? entry : best,
  );
  return `${highest.count}: ${highest.pay}`;
}
