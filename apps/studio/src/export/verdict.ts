import type { DraftBlockerKind } from "../model/registry";
import type { StatusValue } from "../stage-kit/status-row";
import type { PackageKind } from "./client";

export type ExportFlow =
  "idle" | "saving" | "checking" | "save-failed" | "check-failed" | "done";
export type ExportMatch =
  "matches" | "plan" | "version" | "unconfirmed" | "checking";
export type RunChecks = "verified" | "incomplete" | "invalid";

export interface VerdictFacts {
  checks: RunChecks;
  match: ExportMatch;
  kind: PackageKind;
  /** The checks block the chosen package. */
  blocked: boolean;
  blocker: { kind: DraftBlockerKind; reason: string } | undefined;
  unsaved: "never" | "edits" | undefined;
  flow: ExportFlow;
}

export interface VerdictRow {
  tone: StatusValue;
  title: string;
  detail: string;
}

export interface ExportAction {
  intent: "blocker" | "generate" | "download" | "busy";
  label: string;
  reason?: { tone: "plain" | "attention" | "failed"; text: string };
}

const headings = {
  verified: "Verified",
  incomplete: "Incomplete",
  invalid: "Invalid",
} as const;
const earlier = {
  plan: {
    suffix: " for an earlier plan",
    title: "Payout plan changed since this run",
  },
  version: {
    suffix: " for an earlier version",
    title: "Math changed since this run",
  },
} as const;
const blockerLabels: Record<DraftBlockerKind, string> = {
  conflict: "Review save conflict",
  pending: "Review edit",
  archived: "Open game menu",
  deleted: "Open game menu",
};

function action(facts: VerdictFacts): ExportAction {
  const { flow, blocker, unsaved } = facts;
  if (flow === "saving")
    return {
      intent: "busy",
      label: "Saving…",
      reason: { tone: "plain", text: "Step 1 of 2" },
    };
  if (flow === "checking")
    return {
      intent: "busy",
      label: "Verifying package…",
      reason: { tone: "plain", text: "Checking the archive" },
    };
  if (blocker)
    return {
      intent: "blocker",
      label: blockerLabels[blocker.kind],
      reason: { tone: "attention", text: blocker.reason },
    };
  if (facts.blocked)
    return {
      intent: "generate",
      label: "Go to Generate",
      reason: { tone: "failed", text: "Checks block download" },
    };
  const failed = (text: string) => ({ tone: "failed" as const, text });
  if (flow === "check-failed")
    return {
      intent: "download",
      label: "Retry download",
      reason: failed("Check failed"),
    };
  if (!unsaved) return { intent: "download", label: "Verify and download" };
  return {
    intent: "download",
    label: "Save and download",
    reason:
      flow === "save-failed"
        ? failed("Save failed")
        : {
            tone: "attention",
            text: unsaved === "never" ? "Never saved" : "Unsaved edits",
          },
  };
}

function saveRow(facts: VerdictFacts): VerdictRow | undefined {
  const { flow, blocker, unsaved, checks, match } = facts;
  const row = (tone: StatusValue, title: string, detail: string) => ({
    tone,
    title,
    detail,
  });
  if (flow === "saving")
    return row(
      "skipped",
      "Saving your draft…",
      "The download starts after the save.",
    );
  if (flow === "checking")
    return row(
      "skipped",
      "Checking the package…",
      "The server reopens the archive before releasing it.",
    );
  const toDownload = checks === "invalid" ? "" : " to download";
  if (blocker?.kind === "conflict")
    return row(
      "attention",
      `Resolve the save conflict${toDownload}`,
      "This game changed in another tab.",
    );
  if (blocker?.kind === "pending")
    return row(
      "attention",
      `Apply or discard your edit${toDownload}`,
      `${blocker.reason}.`,
    );
  if (blocker?.kind === "archived")
    return row("attention", blocker.reason, "Restore it from the game menu.");
  if (blocker?.kind === "deleted")
    return row(
      "attention",
      blocker.reason,
      "Save your edits as a new game from the game menu.",
    );
  if (flow === "save-failed" && unsaved)
    return row(
      "failed",
      "The draft did not save",
      "Nothing was downloaded. Check your connection, then try again.",
    );
  if (flow === "check-failed")
    return row(
      "failed",
      "The package did not download",
      "Your draft is saved. The server could not finish the check.",
    );
  if (flow === "done")
    return row(
      "passed",
      "Package download started",
      `emotiona-rounds.tar · ${facts.kind === "verified" ? "Verified" : "Development"}`,
    );
  if (!unsaved || checks === "invalid") return undefined;
  const keeps =
    match === "plan" || match === "version"
      ? " Saving keeps your newer edits; the archive holds this run."
      : "";
  return row(
    "attention",
    "Save to download",
    `${unsaved === "never" ? "This game has never been saved." : "Your draft has unsaved edits."}${keeps}`,
  );
}

function mismatchRow({ match, checks }: VerdictFacts) {
  if (match === "matches") return undefined;
  const generate = checks !== "invalid";
  if (match === "checking")
    return {
      tone: "skipped" as const,
      title: "Checking the match",
      detail: "Studio is comparing this run with your draft.",
      generate: false,
    };
  if (match === "unconfirmed")
    return {
      tone: "skipped" as const,
      title: "Match not confirmed",
      detail: "Studio can’t tell whether this run matches your draft.",
      generate,
    };
  return {
    tone: "attention" as const,
    title: earlier[match].title,
    detail: generate ? "You can still download this earlier result." : "",
    generate,
  };
}

/** The run's checks, its match with the draft, and what the draft still needs. */
export function exportVerdict(facts: VerdictFacts) {
  const { checks, match } = facts;
  const changed = match === "plan" || match === "version" ? match : undefined;
  const mark: StatusValue =
    checks === "invalid"
      ? "failed"
      : checks === "incomplete" || changed
        ? "attention"
        : "passed";
  return {
    heading: `${headings[checks]}${changed ? earlier[changed].suffix : ""}`,
    mark,
    matches: match === "matches",
    mismatch: mismatchRow(facts),
    save: saveRow(facts),
    action: action(facts),
  };
}

export type ExportVerdict = ReturnType<typeof exportVerdict>;
