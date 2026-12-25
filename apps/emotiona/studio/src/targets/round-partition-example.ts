import example from "../../../../../libs/emotiona/contract/tests/fixtures/free-spins-v5.json";

// Seed 0 misses the entry threshold. Seed 3 enters, retriggers once, and
// credits 2× in base plus 37.5× over five Free Spins.
export const exampleAuthoring = JSON.stringify({
  ...example,
  modes: example.modes.map((mode) =>
    mode.id === "base"
      ? {
          ...mode,
          strips: [["star", "star", "star", "a"], ...mode.strips.slice(1)],
        }
      : mode,
  ),
  winRules: {
    ...example.winRules,
    rules: example.winRules.rules.map((rule) =>
      rule.id === "a-pay"
        ? { ...rule, awards: [{ count: 3, amount: "2500000" }] }
        : rule,
    ),
  },
});
