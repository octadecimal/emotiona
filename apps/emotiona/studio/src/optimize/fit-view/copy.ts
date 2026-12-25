import type { GeneticConfigInput } from "../../fit/fit-settings";
import type { StageHeading } from "../../model/registry";

export const strategyNames = {
  genetic: "Evolve (genetic)",
  lattice: "Step search",
} as const;

const presetNames = {
  quick: "Quick",
  standard: "Standard",
  deep: "Deep",
  "until-target": "Until target",
  custom: "Custom",
} as const;

export function presetName(config: GeneticConfigInput): string {
  return presetNames[config.preset];
}

export function count(value: number): string {
  return value.toLocaleString("en-US");
}

/** The heading chip for the run's current phase. */
export function headBadge({
  applied,
  running,
  isLattice,
  phase,
  verifiedRounds,
  complete,
  blocked,
}: {
  applied: boolean;
  running: boolean;
  isLattice: boolean;
  phase: string;
  verifiedRounds: number | undefined;
  complete: boolean;
  blocked: boolean;
}): Pick<StageHeading, "badge" | "badgeTone" | "badgeLive" | "badgeTitle"> {
  if (applied) return { badge: `✓ ${phase}`, badgeTone: "good" };
  if (running) {
    const badge = isLattice
      ? "Searching"
      : phase === "Until target"
        ? "Evolving"
        : phase;
    return {
      badge,
      badgeTone: "good",
      badgeLive: badge !== "Paused",
    };
  }
  if (verifiedRounds !== undefined)
    return {
      badge: "✓ Verified",
      badgeTone: "good",
      badgeTitle: `Holdout verified on ${count(verifiedRounds)} independent rounds`,
    };
  if (complete) return { badge: "Complete" };
  if (blocked) return { badge: "Scope blocked", badgeTone: "attention" };
  return { badge: "Ready" };
}
