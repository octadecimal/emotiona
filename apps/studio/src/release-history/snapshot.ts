export interface ReleaseEntry {
  readonly sha: string;
  readonly version: string;
  readonly date: string;
  readonly summary: string;
  readonly pr?: number;
  readonly subjects: readonly string[];
}

export interface ReleaseSnapshot {
  readonly runtimeDigest: string;
  readonly entries: readonly ReleaseEntry[];
}

export function compareReleaseVersions(left: string, right: string): number {
  const leftParts = left.split(".");
  const rightParts = right.split(".");
  for (const [index, part] of leftParts.entries()) {
    const other = rightParts[index] ?? "";
    if (part.length !== other.length) return part.length - other.length;
    if (part !== other) return part < other ? -1 : 1;
  }
  return 0;
}

type StampedRelease =
  | { kind: "development"; snapshot: null }
  | { kind: "preview" | "release"; snapshot: ReleaseSnapshot };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHex(value: unknown, length: number): value is string {
  return (
    typeof value === "string" &&
    value.length === length &&
    !/[^\da-f]/.test(value)
  );
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function isSubject(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseEntry(value: unknown): ReleaseEntry | null {
  if (!isRecord(value)) return null;
  const { sha, version, date, summary, pr, subjects } = value;
  if (
    !isHex(sha, 40) ||
    typeof version !== "string" ||
    version.trim() !== version ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
    !isCalendarDate(date) ||
    !isSubject(summary) ||
    !Array.isArray(subjects) ||
    !subjects.every(isSubject)
  )
    return null;

  const entry = { sha, version, date, summary, subjects };
  if (pr === undefined) return entry;
  if (typeof pr !== "number" || !Number.isSafeInteger(pr) || pr < 1)
    return null;
  return { ...entry, pr };
}

export function parseReleaseSnapshot(value: unknown): ReleaseSnapshot | null {
  if (!isRecord(value)) return null;
  const { runtimeDigest, entries } = value;
  if (
    !isHex(runtimeDigest, 64) ||
    !Array.isArray(entries) ||
    entries.length === 0
  )
    return null;

  const releases: ReleaseEntry[] = [];
  const shas = new Set<string>();
  const prs = new Set<number>();
  for (const value of entries) {
    const release = parseEntry(value);
    const previous = releases.at(-1);
    if (
      !release ||
      shas.has(release.sha) ||
      (release.pr !== undefined && prs.has(release.pr)) ||
      (previous &&
        compareReleaseVersions(previous.version, release.version) <= 0)
    )
      return null;
    releases.push(release);
    shas.add(release.sha);
    if (release.pr !== undefined) prs.add(release.pr);
  }
  return { runtimeDigest, entries: releases };
}

export function readStampedRelease(document: Document): StampedRelease {
  const development = { kind: "development", snapshot: null } as const;
  const stamp = document.getElementById("emotiona-release-history");
  if (
    stamp?.tagName !== "SCRIPT" ||
    stamp.getAttribute("type") !== "application/json"
  )
    return development;
  const kind = stamp.getAttribute("data-build-kind");
  if (kind !== "release" && kind !== "preview") return development;
  try {
    const snapshot = parseReleaseSnapshot(JSON.parse(stamp.textContent));
    return snapshot ? { kind, snapshot } : development;
  } catch {
    return development;
  }
}

export function readReleaseSnapshot(
  document: Document,
): ReleaseSnapshot | null {
  return readStampedRelease(document).snapshot;
}
