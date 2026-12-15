import {
  createPayoutDraft,
  freezeSpec,
  inspectPayoutDraft,
} from "../targets/payout-draft";
import type { PayoutDraft } from "../targets/payout-draft";
import {
  formatOddsPercent,
  parseOddsPercent,
  WHOLE_PROBABILITY,
} from "../targets/payout-decimals";
import { bucketValues } from "../targets/payout-projections";
import { MAX_COUNT, parseRunSpec, serializeRunSpec } from "../targets/service";
import type { ByBucket, RunSpec } from "../targets/service";
import { exactFields, readRecord, wireSize } from "./client";

export const FIXED_MODEL = "solar-ridge";
const MAX_DRAFT_BYTES = 16 * 1024;
const MAX_FIELD_BYTES = 1024;
const VERSION = 1;
const numberFields = [
  "rtpPercent",
  "hitPercent",
  "poolSize",
  "budget",
  "seed",
] as const;
type NumberField = (typeof numberFields)[number];

export type FixedTargets = Readonly<Record<NumberField, string>> & {
  readonly volatility: string;
  readonly mode: RunSpec["quotas"]["mode"];
  readonly counts: readonly string[];
  readonly thresholds: RunSpec["thresholds"];
};

type RawEntry = { readonly text: string; readonly value: string | null };
interface RawEdit {
  readonly balance: "auto" | "manual";
  readonly entries: ByBucket<RawEntry>;
  readonly zeroBaseline: string | null;
}

interface RawEditor {
  readonly opening: RunSpec;
  readonly odds: RawEdit;
  readonly quotas: RawEdit | null;
}

export interface FixedDraft {
  readonly targets: FixedTargets;
  readonly editor: RawEditor | null;
}

type DecodedDraft =
  | { readonly status: "ready"; readonly draft: FixedDraft }
  | { readonly status: "corrupt" | "unsupported" };

export function createFixedDraft(input: RunSpec): FixedDraft {
  const spec = freezeSpec(parseRunSpec(input));
  const {
    rtpPercent,
    hitPercent,
    poolSize,
    budget,
    seed,
    volatility,
    quotas,
    thresholds,
  } = spec;
  return {
    targets: {
      rtpPercent: String(rtpPercent),
      hitPercent: String(hitPercent),
      poolSize: String(poolSize),
      budget: String(budget),
      seed: String(seed),
      volatility,
      mode: quotas.mode,
      thresholds,
      counts:
        quotas.mode === "fixed"
          ? quotas.counts.map(String)
          : bucketValues(() => "0"),
    },
    editor: null,
  };
}

function invalid(): never {
  throw new Error("Invalid fixed draft.");
}

function rawField(value: unknown): string {
  return typeof value === "string" && wireSize(value) <= MAX_FIELD_BYTES
    ? value
    : invalid();
}

function buckets<T>(
  value: unknown,
  decode: (value: unknown) => T,
): ByBucket<T> {
  if (!Array.isArray(value) || value.length !== 9) return invalid();
  return bucketValues((bucket) => decode(value[bucket]));
}

function readTargets(value: unknown): FixedTargets {
  const targets = readRecord(value);
  exactFields(targets, [
    ...numberFields,
    "volatility",
    "mode",
    "counts",
    "thresholds",
  ]);
  const { mode } = targets;
  if (mode !== "fitted" && mode !== "fixed") return invalid();
  const thresholds = buckets(targets.thresholds, (threshold) => {
    if (
      typeof threshold !== "number" ||
      !Number.isFinite(threshold) ||
      threshold < 0 ||
      threshold > 1
    )
      return invalid();
    return threshold;
  });
  if (
    thresholds[8] !== 1 ||
    thresholds.some((value, bucket) => value < (thresholds[bucket - 1] ?? 0))
  )
    return invalid();
  return {
    rtpPercent: rawField(targets.rtpPercent),
    hitPercent: rawField(targets.hitPercent),
    poolSize: rawField(targets.poolSize),
    budget: rawField(targets.budget),
    seed: rawField(targets.seed),
    volatility: rawField(targets.volatility),
    mode,
    counts: buckets(targets.counts, rawField),
    thresholds,
  };
}

function rawInteger(value: unknown): string | null {
  if (value === null) return null;
  return typeof value === "string" && /^-?(?:0|[1-9]\d{0,325})$/u.test(value)
    ? value
    : invalid();
}

function readEdit(value: unknown): RawEdit {
  const edit = readRecord(value);
  exactFields(edit, ["balance", "entries", "zeroBaseline"]);
  const { balance } = edit;
  if (balance !== "auto" && balance !== "manual") return invalid();
  return {
    balance,
    zeroBaseline: rawInteger(edit.zeroBaseline),
    entries: buckets(edit.entries, (value) => {
      const entry = readRecord(value);
      exactFields(entry, ["text", "value"]);
      return { text: rawField(entry.text), value: rawInteger(entry.value) };
    }),
  };
}

function rawEditor(value: unknown): RawEditor | null {
  if (value === null) return null;
  const editor = readRecord(value);
  exactFields(editor, ["opening", "odds", "quotas"]);
  const opening = freezeSpec(parseRunSpec(editor.opening));
  const raw = {
    opening,
    odds: readEdit(editor.odds),
    quotas: editor.quotas === null ? null : readEdit(editor.quotas),
  };
  restoreEditor(raw);
  return raw;
}

export function encodeFixedDraft(draft: FixedDraft) {
  const encoded = {
    version: VERSION,
    targets: draft.targets,
    editor: draft.editor,
  };
  const decoded = decodeFixedDraft(encoded);
  if (decoded.status !== "ready") return invalid();
  return { version: VERSION, ...decoded.draft };
}

export function decodeFixedDraft(value: unknown): DecodedDraft {
  try {
    const raw = readRecord(value);
    if (raw.version !== VERSION) {
      return {
        status:
          typeof raw.version === "number" &&
          Number.isSafeInteger(raw.version) &&
          raw.version > VERSION
            ? "unsupported"
            : "corrupt",
      };
    }
    exactFields(raw, ["version", "targets", "editor"]);
    if (wireSize(JSON.stringify(raw)) > MAX_DRAFT_BYTES)
      return { status: "corrupt" };
    const targets = readTargets(raw.targets);
    const editor = rawEditor(raw.editor);
    if (editor) {
      const { spec } = validateFixedTargets(targets);
      if (!spec || serializeRunSpec(spec) !== serializeRunSpec(editor.opening))
        return { status: "corrupt" };
    }
    return { status: "ready", draft: { targets, editor } };
  } catch {
    return { status: "corrupt" };
  }
}

function number(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

export function validateFixedTargets(targets: FixedTargets) {
  try {
    const spec = freezeSpec(
      parseRunSpec({
        rtpPercent: number(targets.rtpPercent),
        hitPercent: number(targets.hitPercent),
        poolSize: number(targets.poolSize),
        budget: number(targets.budget),
        seed: number(targets.seed),
        volatility: targets.volatility,
        thresholds: targets.thresholds,
        quotas:
          targets.mode === "fixed"
            ? { mode: "fixed", counts: targets.counts.map(number) }
            : { mode: "fitted" },
      }),
    );
    return { spec, issue: null };
  } catch (error) {
    return {
      spec: null,
      issue:
        error instanceof Error ? error : new Error("Invalid Targets settings."),
    };
  }
}

function snapshotEdit(
  edit: PayoutDraft["odds"] | NonNullable<PayoutDraft["quotas"]>,
): RawEdit {
  return {
    balance: edit.balance,
    entries: bucketValues((bucket) => ({
      text: edit.entries[bucket].text,
      value: edit.entries[bucket].value?.toString() ?? null,
    })),
    zeroBaseline: edit.zeroBaseline?.toString() ?? null,
  };
}

function payoutSnapshot(draft: PayoutDraft): RawEditor {
  return {
    opening: draft.opening,
    odds: snapshotEdit(draft.odds),
    quotas: draft.quotas && snapshotEdit(draft.quotas),
  };
}

export function captureEditor(
  targets: FixedTargets,
  editor: PayoutDraft | null,
): FixedDraft {
  return { targets, editor: editor === null ? null : payoutSnapshot(editor) };
}

function restoreEdit<T>(
  edit: RawEdit,
  decode: (value: string) => T,
  validText: (text: string, value: T | null) => boolean,
) {
  return {
    balance: edit.balance,
    zeroBaseline: edit.zeroBaseline === null ? null : decode(edit.zeroBaseline),
    entries: bucketValues((bucket) => {
      const raw = edit.entries[bucket];
      const value = raw.value === null ? null : decode(raw.value);
      if (!validText(raw.text, value)) return invalid();
      return { text: raw.text, value };
    }),
  };
}

function oddsUnits(raw: string) {
  const value = BigInt(raw);
  if (value < -8n * WHOLE_PROBABILITY || value > WHOLE_PROBABILITY)
    return invalid();
  return value;
}

function quotaUnits(raw: string) {
  const value = Number(raw);
  if (
    !Number.isSafeInteger(value) ||
    value < -8 * MAX_COUNT ||
    value > MAX_COUNT
  )
    return invalid();
  return value;
}

function restoreEditor(raw: RawEditor): PayoutDraft {
  const initial = createPayoutDraft(raw.opening);
  return {
    ...initial,
    odds: restoreEdit(
      raw.odds,
      oddsUnits,
      (text, value) =>
        parseOddsPercent(text) === value ||
        (value !== null && formatOddsPercent(value) === text),
    ),
    quotas:
      raw.quotas &&
      restoreEdit(raw.quotas, quotaUnits, (text, value) => {
        const parsed =
          /^\d+$/u.test(text.trim()) && Number(text) <= MAX_COUNT
            ? Number(text)
            : null;
        return parsed === value || (value !== null && String(value) === text);
      }),
  };
}

/** Restore editable payout inputs and recompute the projection with idle planning. */
export function inspectEditor(draft: FixedDraft): PayoutDraft | null {
  return draft.editor === null ? null : restoreEditor(draft.editor);
}

export function openEditor(draft: FixedDraft): FixedDraft {
  if (draft.editor !== null) return draft;
  const { spec } = validateFixedTargets(draft.targets);
  return spec === null
    ? draft
    : { ...draft, editor: payoutSnapshot(createPayoutDraft(spec)) };
}

export function updateEditor(
  draft: FixedDraft,
  editor: PayoutDraft,
): FixedDraft {
  if (
    !draft.editor ||
    JSON.stringify(draft.editor.opening) !== JSON.stringify(editor.opening)
  )
    return draft;
  return { ...draft, editor: payoutSnapshot(editor) };
}

export function cancelEditor(draft: FixedDraft): FixedDraft {
  return { ...draft, editor: null };
}

export function applyEditor(draft: FixedDraft): FixedDraft | null {
  const editor = inspectEditor(draft);
  if (!editor) return null;
  const { spec } = inspectPayoutDraft(editor);
  if (!spec) return null;
  const { quotas, thresholds } = spec;
  const unchangedFixedCounts =
    editor.opening.quotas.mode === "fixed" &&
    quotas.mode === "fixed" &&
    quotas.counts.every(
      (count, bucket) => count === number(draft.targets.counts[bucket] ?? ""),
    );
  return {
    editor: null,
    targets: {
      ...draft.targets,
      thresholds,
      mode: quotas.mode,
      counts:
        quotas.mode === "fixed" && !unchangedFixedCounts
          ? quotas.counts.map(String)
          : draft.targets.counts,
    },
  };
}

export function discardFixedDraft(
  _draft: FixedDraft,
  baseline: RunSpec,
): FixedDraft {
  return createFixedDraft(baseline);
}
