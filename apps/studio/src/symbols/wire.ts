import { Ajv2020 } from "ajv/dist/2020.js";
import v1Schema from "../../../../docs/solar-ridge/service/schema.json" with { type: "json" };
import v2Schema from "../../../../docs/symbol-model/v2/schema.json" with { type: "json" };
import { requireContract, SymbolContractError } from "./errors";
import type { SymbolServiceProblem } from "./errors";
import type { Swap } from "../targets/service";
import type { SymbolDetail } from "./edits";
import type { SymbolSearchResult } from "./search/types";
import type {
  SymbolBundle,
  SymbolExportRequest,
  SymbolReplayResult,
} from "./files";
import type {
  SymbolForecast,
  SymbolForecastRequest,
  SymbolPlan,
  SymbolRun,
  SymbolRunSpec,
} from "./types";

export const MAX_SYMBOL_REQUEST_BYTES = 65_536;
export const MAX_SYMBOL_RESPONSE_BYTES = 8_388_608;
export const MAX_SYMBOL_BUNDLE_BYTES = 16_777_216;

const ajv = new Ajv2020({ strict: true, ownProperties: true });
ajv.addSchema(v1Schema).addSchema(v2Schema);

export function frozenJson<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) frozenJson(child);
    Object.freeze(value);
  }
  return value;
}

interface SymbolDefinitions {
  ForecastRequest: SymbolForecastRequest;
  RunSpec: SymbolRunSpec;
  Forecast: SymbolForecast;
  Plan: SymbolPlan;
  Run: SymbolRun;
  DetailRequest: { readonly spec: SymbolRunSpec; readonly seed: number };
  Detail: SymbolDetail;
  SwapRequest: {
    readonly spec: SymbolRunSpec;
    readonly swaps: readonly Swap[];
  };
  SwapResult: { readonly shuffledSeeds: string; readonly fingerprint: string };
  Search: SymbolSearchResult;
  ExportRequest: SymbolExportRequest;
  Bundle: SymbolBundle;
  ReplayResult: SymbolReplayResult;
  ErrorResponse: { readonly error: SymbolServiceProblem };
}

function validator<T>(definition: string) {
  const validate = ajv.getSchema<T>(definition);
  if (!validate || "$async" in validate)
    throw new Error("Unknown synchronous contract definition " + definition);
  return validate;
}

export function readSymbolShape<T extends keyof SymbolDefinitions>(
  definition: T,
  value: unknown,
  code = "invalid_response",
): SymbolDefinitions[T] {
  const validate = validator<SymbolDefinitions[T]>(
    v2Schema.$id + "#/$defs/" + definition,
  );
  if (validate(value)) return value;
  const issue =
    validate.errors?.find(
      ({ keyword, instancePath }) =>
        keyword === "const" && instancePath.startsWith("/versions/"),
    ) ??
    validate.errors?.find(
      ({ keyword }) => keyword === "additionalProperties",
    ) ??
    validate.errors?.[0];
  const path = issue?.instancePath ?? "";
  const field: unknown =
    issue?.params.additionalProperty ?? issue?.params.missingProperty;
  const version = issue?.keyword === "const" && path.startsWith("/versions/");
  throw new SymbolContractError(
    version && code !== "invalid_response" ? "unsupported_api_version" : code,
    typeof field === "string" ? path + "/" + pointerPart(field) : path,
    issue?.message ?? "Invalid symbol service payload.",
  );
}

/** Unnarrowed schema validation for integration contract tests and later operations. */
export function checkSymbolSchema(
  definitionId: string,
  value: unknown,
): boolean {
  return validator(definitionId)(value);
}

function pointerPart(value: string): string {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}

/**
 * Scan the wire tokens before JSON.parse can collapse duplicate names or round
 * numeric tokens. The mixed comparison exception applies only inside a v1 spec.
 */
export function parseSymbolJson(
  raw: string | Uint8Array,
  maximumBytes: number,
  mixedComparison = false,
  limitCode = "request_too_large",
): unknown {
  requireContract(
    (typeof raw === "string"
      ? new TextEncoder().encode(raw).byteLength
      : raw.byteLength) <= maximumBytes,
    "",
    "The JSON exceeds its encoded byte limit.",
    limitCode,
  );

  let text: string;
  try {
    text =
      typeof raw === "string"
        ? raw
        : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
            raw,
          );
  } catch {
    throw new SymbolContractError(
      "malformed_json",
      "",
      "Use valid UTF-8 JSON.",
    );
  }

  const primitive =
    /(?:-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?|true|false|null)/y;
  const whitespace = /[ \t\n\r]*/y;
  const unpairedSurrogate = /[\ud800-\udfff]/u;
  const noninteger: string[] = [];
  let cursor = 0;

  function invalid(
    path: string,
    message = "Send one well-formed JSON value.",
  ): never {
    throw new SymbolContractError("malformed_json", path, message);
  }

  function peek(): string | undefined {
    whitespace.lastIndex = cursor;
    whitespace.test(text);
    cursor = whitespace.lastIndex;
    return text[cursor];
  }

  function string(path: string): string {
    const start = cursor++;
    while (cursor < text.length) {
      const character = text[cursor++];
      if (character === "\\") {
        cursor++;
      } else if (character === '"') {
        let decoded: unknown;
        try {
          decoded = JSON.parse(text.slice(start, cursor));
        } catch {
          return invalid(path);
        }
        if (typeof decoded !== "string" || unpairedSurrogate.test(decoded))
          return invalid(
            path,
            "Use paired Unicode surrogates in JSON strings.",
          );
        return decoded;
      }
    }
    return invalid(path);
  }

  function value(path: string, depth: number): void {
    if (depth > 64) return invalid(path, "The JSON is nested too deeply.");
    switch (peek()) {
      case "{": {
        cursor++;
        const names = new Set<string>();
        if (peek() !== "}") {
          do {
            if (peek() !== '"') return invalid(path);
            const key = string(path);
            const child = path + "/" + pointerPart(key);
            if (names.has(key))
              return invalid(child, "Object names must be unique.");
            names.add(key);
            if (peek() !== ":") return invalid(child);
            cursor++;
            value(child, depth + 1);
          } while (peek() === "," && ++cursor);
          if (peek() !== "}") return invalid(path);
        }
        cursor++;
        break;
      }
      case "[": {
        cursor++;
        let index = 0;
        if (peek() !== "]") {
          do {
            value(path + "/" + index++, depth + 1);
          } while (peek() === "," && ++cursor);
          if (peek() !== "]") return invalid(path);
        }
        cursor++;
        break;
      }
      case '"':
        string(path);
        break;
      default: {
        primitive.lastIndex = cursor;
        const token = primitive.exec(text)?.[0];
        if (!token) return invalid(path);
        cursor = primitive.lastIndex;
        if (/[.eE]/u.test(token) && /^-?[0-9]/u.test(token)) {
          if (!mixedComparison)
            return invalid(path, "Use an integer token for v2 numbers.");
          noninteger.push(path);
        }
      }
    }
  }

  value("", 0);
  if (peek() !== undefined) return invalid("");
  const parsed: unknown = JSON.parse(text);
  for (const path of noninteger) {
    const side = /^\/(active|baseline)\/spec\//u.exec(path)?.[1];
    const entry: unknown =
      side && parsed !== null && typeof parsed === "object" && side in parsed
        ? (parsed as Record<string, unknown>)[side]
        : null;
    if (!(
      entry &&
      typeof entry === "object" &&
      "apiVersion" in entry &&
      entry.apiVersion === 1
    ))
      return invalid(path, "Use an integer token for v2 numbers.");
  }
  return parsed;
}
