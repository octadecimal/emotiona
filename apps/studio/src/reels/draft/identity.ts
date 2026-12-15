import {
  encodeReelJson,
  readReelForecastRequest,
  readReelRunSpec,
  readReelShape,
  REEL_BUNDLE_BYTES,
} from "./wire";
import type {
  ReelForecast,
  ReelForecastRequest,
  ReelModel,
  ReelRunSpec,
  ReelSwap,
} from "./wire";
import type { SymbolQuota } from "../../symbols/types";
import { compareFractions, parseFraction } from "../../symbols/exact";
import { requireContract } from "../../symbols/errors";

const encoder = new TextEncoder();

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export const sameReelForecast = (a: ReelForecast, b: ReelForecast) =>
  canonicalJson(a) === canonicalJson(b);

function mathModel({ symbols, ...model }: ReelModel) {
  return { ...model, symbols: symbols.map(({ id, tiers }) => ({ id, tiers })) };
}

export function forecastIdentityInput(value: ReelForecastRequest): string {
  const { model, versions } = readReelForecastRequest(value);
  return canonicalJson({ model: mathModel(model), versions });
}

export function runIdentityInput(
  value: ReelRunSpec,
  quotas: readonly SymbolQuota[],
  swaps: readonly ReelSwap[],
): string {
  const { model, ...fields } = readReelRunSpec(value);
  readReelShape("KeyedCounts", quotas);
  readReelShape("Swaps", swaps);
  let previous: ReturnType<typeof parseFraction> | undefined;
  for (const { key } of quotas) {
    const next = parseFraction(key, "/quotas");
    requireContract(
      !previous || compareFractions(previous, next) < 0,
      "/quotas",
      "Resolved keys must increase in exact payout order.",
    );
    previous = next;
  }
  requireContract(
    quotas.reduce((sum, quota) => sum + quota.count, 0) === value.poolSize,
    "/quotas",
    "Resolved quotas must add up to the pool size.",
  );
  encodeReelJson({ spec: value, quotas, swaps }, REEL_BUNDLE_BYTES);
  return canonicalJson({
    spec: { ...fields, model: mathModel(model) },
    quotas,
    swaps,
  });
}

export function planIdentityInput(value: ReelRunSpec): string {
  const { model, ...fields } = readReelRunSpec(value);
  return canonicalJson({ ...fields, model: mathModel(model) });
}

export const forecastIdentityBytes = (request: ReelForecastRequest) =>
  encoder.encode(
    "emotiona-reel-forecast-v3\0" + forecastIdentityInput(request),
  );

export const runIdentityBytes = (
  spec: ReelRunSpec,
  quotas: readonly SymbolQuota[],
  swaps: readonly ReelSwap[],
) =>
  encoder.encode("emotiona-reel-v3\0" + runIdentityInput(spec, quotas, swaps));

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export const hashReelForecast = (request: ReelForecastRequest) =>
  sha256(forecastIdentityBytes(request));
export const hashReelRun = (
  spec: ReelRunSpec,
  quotas: readonly SymbolQuota[],
  swaps: readonly ReelSwap[],
) => sha256(runIdentityBytes(spec, quotas, swaps));

/** Stream revision 1. Fixture and contract checks use the same pinned byte layout. */
export async function reelStop(
  domain: number,
  counter: bigint,
  lane: number,
  length: number,
): Promise<number> {
  const range = 2n ** 64n;
  requireContract(
    Number.isInteger(domain) && domain >= 0 && domain <= 4,
    "/domain",
    "Unknown stream domain.",
  );
  requireContract(
    counter >= 0n && counter < range,
    "/counter",
    "Counter exceeds its byte width.",
  );
  requireContract(
    Number.isInteger(lane) && lane >= 0 && lane <= 0xffff_ffff,
    "/lane",
    "Lane exceeds its byte width.",
  );
  requireContract(
    Number.isSafeInteger(length) && length > 0,
    "/length",
    "Stop bounds must be positive integers.",
  );
  const bytes = new Uint8Array(32);
  bytes.set(encoder.encode("emotiona-reel-v"));
  const view = new DataView(bytes.buffer);
  view.setUint8(15, 1);
  view.setUint8(16, domain);
  view.setBigUint64(17, counter);
  view.setUint32(25, lane);
  const bound = BigInt(length);
  const threshold = range % bound;
  for (let attempt = 0; attempt < 8; attempt++) {
    view.setUint8(31, attempt);
    const digest = new DataView(await crypto.subtle.digest("SHA-256", bytes));
    const product = digest.getBigUint64(0) * bound;
    if (product % range >= threshold) return Number(product / range);
  }
  throw new Error("Reel stream exhausted its eight attempts.");
}
