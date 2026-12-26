export declare const FINGERPRINTED_ENV: ReadonlySet<string>;
export declare const OVERRIDE_PATTERNS: readonly RegExp[];

export type EnvRecord = Readonly<Record<string, string | undefined>>;
export type ToolVersionRunner = (program: string, args: readonly string[]) => string;

export interface HasEnvOverrideOptions {
  platform?: NodeJS.Platform | undefined;
  allowedEnv?: ReadonlySet<string> | undefined;
  patterns?: readonly RegExp[] | undefined;
}

export interface CustomConfigOptions {
  rootDir?: string | undefined;
  env?: EnvRecord | undefined;
  homeDir?: string | undefined;
  platform?: NodeJS.Platform | undefined;
}

export interface ReadToolVersionOptions {
  cwd?: string | undefined;
  env?: EnvRecord | undefined;
  timeoutMs?: number | undefined;
}

export interface ProbeNativeToolsOptions {
  platform?: NodeJS.Platform | undefined;
  host?: string | null | undefined;
  env?: EnvRecord | undefined;
  cwd?: string | undefined;
  runVersion?: ToolVersionRunner | undefined;
}

export interface FingerprintOptions {
  rootDir?: string | undefined;
  env?: EnvRecord | undefined;
  homeDir?: string | undefined;
  platform?: NodeJS.Platform | undefined;
  arch?: string | undefined;
  machineName?: string | undefined;
  osRelease?: string | undefined;
  runVersion?: ToolVersionRunner | undefined;
}

export declare function normalizeEnv(
  env?: EnvRecord | undefined,
  platform?: NodeJS.Platform | undefined,
): Array<[string, string]>;

export declare function hasEnvOverride(
  env?: EnvRecord | undefined,
  options?: HasEnvOverrideOptions | undefined,
): boolean;

export declare function hasCustomCargoConfig(
  options?: CustomConfigOptions | undefined,
): boolean;

export declare function crateFolders(rootDir: string): string[];

export declare function hasCustomConfig(
  options?: CustomConfigOptions | undefined,
): boolean;

export declare function parseRustcHost(rustcVerboseVersion: string): string | null;

export declare function readToolVersion(
  program: string,
  args?: readonly string[] | undefined,
  options?: ReadToolVersionOptions | undefined,
): string;

export declare function probeNativeTools(
  options?: ProbeNativeToolsOptions | undefined,
): Array<[string, string]> | [string, string, string];

export declare function fingerprint(
  options?: FingerprintOptions | undefined,
): string;
