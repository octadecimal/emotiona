import type { GenerationJob } from "./client";

export interface RunLabelMetadata {
  readonly id: string;
  /** Unix timestamp in seconds (from API history) or milliseconds. */
  readonly createdAt?: number | null | undefined;
  /** Proven seed budget from history, job, or report. Never infer a preset name from it. */
  readonly seedBudget?: number | null | undefined;
  /** Actual retained rounds (never substitute maxRetained cap). */
  readonly retained?: number | null | undefined;
  readonly state?: GenerationJob["state"] | undefined;
  readonly available?: boolean | undefined;
  readonly source?: string | undefined;
}

export interface RunLabelOptions {
  readonly disambiguate?: boolean | undefined;
  readonly locale?: string | undefined;
  readonly timeZone?: string | undefined;
}

const stateLabels: Readonly<Record<GenerationJob["state"], string>> = {
  queued: "Queued",
  running: "Running",
  paused: "Paused",
  cancelled: "Cancelled",
  failed: "Shortfall",
  succeeded: "Completed",
};

export function formatCompactSeedCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return "0";
  if (count >= 1_000_000 && count % 1_000_000 === 0) {
    return `${count / 1_000_000}M`;
  }
  if (count >= 1_000 && count % 1_000 === 0) {
    return `${count / 1_000}k`;
  }
  return count.toLocaleString("en-US");
}

function toTimestampMs(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  // API history uses Unix seconds (~1.7e9); Date.now() uses ms (~1.7e12).
  return value < 1e12 ? value * 1000 : value;
}

export function formatRunTimestamp(
  createdAt: number | null | undefined,
  options?: Pick<RunLabelOptions, "locale" | "timeZone">,
): string | null {
  const ms = toTimestampMs(createdAt);
  if (ms === null) return null;
  try {
    return new Intl.DateTimeFormat(options?.locale, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      ...(options?.timeZone ? { timeZone: options.timeZone } : {}),
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  }
}

export function shortRunId(id: string): string {
  return id.slice(0, 8);
}

function baseRunLabel(
  meta: RunLabelMetadata,
  options?: Pick<RunLabelOptions, "locale" | "timeZone">,
): { text: string; hasId: boolean } {
  const parts: string[] = [];
  const time = formatRunTimestamp(meta.createdAt, options);
  if (time) parts.push(time);

  if (
    typeof meta.seedBudget === "number" &&
    Number.isInteger(meta.seedBudget) &&
    meta.seedBudget > 0
  ) {
    parts.push(`${formatCompactSeedCount(meta.seedBudget)} seeds`);
  }

  if (
    typeof meta.retained === "number" &&
    Number.isInteger(meta.retained) &&
    meta.retained >= 0
  ) {
    parts.push(`${meta.retained.toLocaleString("en-US")} kept`);
  }

  if (meta.available === false) {
    parts.push("Expired");
  } else if (meta.state && meta.state !== "succeeded") {
    parts.push(stateLabels[meta.state]);
  }

  if (parts.length === 0) {
    const prefix = meta.source?.trim() || "Result";
    return { text: `${prefix} ${shortRunId(meta.id)}`, hasId: true };
  }

  return { text: parts.join(" · "), hasId: false };
}

export function formatRunLabel(
  meta: RunLabelMetadata,
  options?: RunLabelOptions,
): string {
  const base = baseRunLabel(meta, options);
  if (options?.disambiguate && !base.hasId) {
    return `${base.text} · ${shortRunId(meta.id)}`;
  }
  return base.text;
}

export function formatRunLabels(
  items: readonly RunLabelMetadata[],
  options?: Pick<RunLabelOptions, "locale" | "timeZone">,
): ReadonlyMap<string, string> {
  const preliminary = items.map((item) => ({
    item,
    base: baseRunLabel(item, options),
  }));
  const counts = new Map<string, number>();
  for (const { base } of preliminary) {
    counts.set(base.text, (counts.get(base.text) ?? 0) + 1);
  }
  const result = new Map<string, string>();
  for (const { item, base } of preliminary) {
    const collides = (counts.get(base.text) ?? 0) > 1;
    result.set(
      item.id,
      collides && !base.hasId
        ? `${base.text} · ${shortRunId(item.id)}`
        : base.text,
    );
  }
  return result;
}
