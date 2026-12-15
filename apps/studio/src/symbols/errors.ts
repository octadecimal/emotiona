export class SymbolContractError extends Error {
  override readonly name: string = "SymbolContractError";

  constructor(
    readonly code: string,
    readonly path: string | null,
    message: string,
  ) {
    super(message);
  }
}

export function requireContract(
  condition: unknown,
  path: string,
  message: string,
  code = "invalid_response",
): asserts condition {
  if (!condition) throw new SymbolContractError(code, path, message);
}

interface ErrorFields {
  readonly message: string;
  readonly path: string | null;
}

export type SymbolServiceProblem =
  | (ErrorFields & {
      readonly code: "unsupplied_quota";
      readonly key: string;
      readonly support: "impossible" | "unseen";
    })
  | (ErrorFields & {
      readonly code:
        | "malformed_json"
        | "unauthenticated"
        | "forbidden_origin"
        | "unsupported_api_version"
        | "request_too_large"
        | "unsupported_media_type"
        | "invalid_run_spec"
        | "invalid_model"
        | "model_limit"
        | "seed_range_overflow"
        | "invalid_quotas"
        | "invalid_quota_total"
        | "invalid_fit_basis"
        | "infeasible_targets"
        | "insufficient_sample_support"
        | "estimate_overflow"
        | "empty_pool"
        | "budget_below_pool"
        | "seed_out_of_range"
        | "invalid_swap"
        | "unsupported_bundle_version"
        | "bundle_mismatch"
        | "different_games"
        | "retry_exhausted"
        | "response_too_large"
        | "internal_error"
        | "service_busy";
    });

export class SymbolServiceError extends SymbolContractError {
  override readonly name: string = "SymbolServiceError";

  constructor(
    readonly status: number,
    readonly problem: SymbolServiceProblem,
    readonly retryAfterSeconds: number | null,
  ) {
    super(problem.code, problem.path, problem.message);
  }
}
