import { sections } from "../catalog";
import type { VisitResult } from "../Guide";

const featuredResults: Readonly<Record<string, string>> = {
  "seeds:0": "Seed 42 paid 3× again",
  "buckets:0": "Third 3× discarded at 2/2 kept",
  "compare:0": "Pool filled at draw 101,960",
  "checks:0": "Better odds passed all five checks",
  "open-game:0": "Private draft restored",
  "share-result:0": "Public audience revealed",
};

function briefResult({ key, message, example }: VisitResult) {
  if (key === "export-replay:0")
    return example ? "Pool verification skipped" : "Pool replay verified";
  const brief = featuredResults[key] ?? message;
  return `${example ? "Example" : "Completed"} · ${brief}`;
}

export function VisitRecap({ history }: { history: readonly VisitResult[] }) {
  return (
    <ul
      className="tour-extra keeping-recap"
      aria-label="Visit recap"
      role="list"
    >
      {sections.map(({ id, label }) => {
        const results = history.filter(({ section }) => section === id);
        if (!results.length) return null;
        const highlights = results.filter(
          ({ key }) =>
            Object.hasOwn(featuredResults, key) || key === "export-replay:0",
        );
        const chosen = highlights.length ? highlights : results.slice(-1);
        const otherSkipped = results.filter(
          (result) => result.example && !chosen.includes(result),
        ).length;
        return (
          <li key={id}>
            <strong>{label}</strong>
            <span>{chosen.map(briefResult).join(" · ")}</span>
            {otherSkipped > 0 && <span>{otherSkipped} more skipped</span>}
          </li>
        );
      })}
    </ul>
  );
}
