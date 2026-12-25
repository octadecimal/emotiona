interface IsolationPolicy {
  readonly allowed: readonly string[];
  readonly blockedPackages: readonly string[];
  readonly message: string;
}

export const moduleLayers: ReadonlyMap<string, number | null>;
export const studioPrivatePackages: readonly string[];
export const isolatedModules: ReadonlyMap<string, IsolationPolicy>;
export const testFileGlob: string;
export const testSupportFiles: readonly string[];
export function isFolder(name: string): boolean;
export function allowsImport(owner: string, target: string): boolean;
export function escapeRegex(name: string): string;
export const verifierPrivateFolders: readonly string[];
export const verifierPrivateRoots: readonly string[];
export const verifierPrivateSourcePattern: RegExp;
export const signInPrivateSourcePattern: RegExp;
