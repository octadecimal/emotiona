declare module "*scripts/ci/cargo-cache-input.mjs" {
  type CargoCacheInput =
    typeof import("../../../../scripts/ci/cargo-cache-input");

  export type EnvRecord =
    import("../../../../scripts/ci/cargo-cache-input").EnvRecord;
  export type ToolVersionRunner =
    import("../../../../scripts/ci/cargo-cache-input").ToolVersionRunner;
  export type HasEnvOverrideOptions =
    import("../../../../scripts/ci/cargo-cache-input").HasEnvOverrideOptions;
  export type CustomConfigOptions =
    import("../../../../scripts/ci/cargo-cache-input").CustomConfigOptions;
  export type ReadToolVersionOptions =
    import("../../../../scripts/ci/cargo-cache-input").ReadToolVersionOptions;
  export type ProbeNativeToolsOptions =
    import("../../../../scripts/ci/cargo-cache-input").ProbeNativeToolsOptions;
  export type FingerprintOptions =
    import("../../../../scripts/ci/cargo-cache-input").FingerprintOptions;

  export const FINGERPRINTED_ENV: CargoCacheInput["FINGERPRINTED_ENV"];
  export const OVERRIDE_PATTERNS: CargoCacheInput["OVERRIDE_PATTERNS"];
  export const normalizeEnv: CargoCacheInput["normalizeEnv"];
  export const hasEnvOverride: CargoCacheInput["hasEnvOverride"];
  export const hasCustomCargoConfig: CargoCacheInput["hasCustomCargoConfig"];
  export const hasCustomConfig: CargoCacheInput["hasCustomConfig"];
  export const parseRustcHost: CargoCacheInput["parseRustcHost"];
  export const readToolVersion: CargoCacheInput["readToolVersion"];
  export const probeNativeTools: CargoCacheInput["probeNativeTools"];
  export const fingerprint: CargoCacheInput["fingerprint"];
}
