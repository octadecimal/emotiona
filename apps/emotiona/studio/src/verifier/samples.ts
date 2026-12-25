import runV2CoreBase64 from "../../../../../libs/emotiona/export/tests/fixtures/run-v2-core.tar?base64";
import runV8ComposedBase64 from "../../../../../libs/emotiona/export/tests/fixtures/run-v8-composed-per-bucket.tar?base64";

export interface BundledSample {
  readonly id: "v2-core" | "v8-composed";
  readonly label: string;
  readonly subtitle: string;
  readonly badge: string;
  readonly icon: "bell" | "star";
  readonly filename: string;
  readonly description: string;
  readonly getBytes: () => Uint8Array;
}

function decodeBase64(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const cache = new Map<string, Uint8Array>();

function cachedDecode(key: string, base64: string): Uint8Array {
  const existing = cache.get(key);
  if (existing !== undefined) return existing;
  const decoded = decodeBase64(base64);
  cache.set(key, decoded);
  return decoded;
}

export const BUNDLED_SAMPLES: readonly BundledSample[] = [
  {
    id: "v2-core",
    label: "Classic Lines",
    subtitle: "Archive v2 · lines only",
    badge: "v2 Core",
    icon: "bell",
    filename: "run-v2-core.tar",
    description: "5×3 classic paylines run package verified in Rust",
    getBytes: () => cachedDecode("v2-core", runV2CoreBase64),
  },
  {
    id: "v8-composed",
    label: "Composed Features",
    subtitle: "Archive v8 · Free Spins and cascades",
    badge: "v8 Composed",
    icon: "star",
    filename: "run-v8-composed-per-bucket.tar",
    description:
      "Per-bucket composed evaluator with features, grid transforms, and locked coins",
    getBytes: () => cachedDecode("v8-composed", runV8ComposedBase64),
  },
];
