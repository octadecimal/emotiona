const layers = [
  [
    "round-contract",
    "grid-motion",
    "brand.tsx",
    "skyline-art.tsx",
    "emotiona.svg",
    "styles.css",
  ],
  ["preferences"],
  ["showcase", "release-history"],
  ["auth"],
  ["model", "accounts"],
  ["games", "runs", "round-player"],
  ["stage-kit"],
  ["fit"],
  [
    "editor",
    "targets",
    "optimize",
    "generation",
    "analysis",
    "export",
    "playtest",
    "library",
  ],
  ["tour", "chat"],
  ["studio"],
  ["main.tsx", "sign-in-main.tsx", "verify-main.tsx", "connect-main.tsx"],
];

export const moduleLayers = new Map(
  layers.flatMap((names, layer) => names.map((name) => [name, layer + 1])),
);
moduleLayers.set("verifier", null);

export const studioPrivatePackages = [
  "@tanstack/react-router",
  "@hookstate/core",
  "react-joyride",
  "ajv",
];

const verifierPolicy = {
  allowed: ["brand.tsx", "skyline-art.tsx", "grid-motion"],
  blockedPackages: studioPrivatePackages,
  message:
    "Public /verify code must stay strictly isolated from private Studio modules and Studio-only runtime packages so verify.html never leaks authenticated Studio code.",
};

export const isolatedModules = new Map([
  ["verifier", verifierPolicy],
  [
    "verify-main.tsx",
    { ...verifierPolicy, allowed: ["verifier", "styles.css"] },
  ],
  [
    "grid-motion",
    {
      allowed: [],
      blockedPackages: studioPrivatePackages,
      message:
        "src/grid-motion is shared by Studio Playtest and public /verify, so it must not import private Studio modules, /verify modules, or Studio-only runtime packages.",
    },
  ],
  [
    "showcase",
    {
      allowed: ["preferences", "skyline-art.tsx"],
      blockedPackages: [],
      message:
        "src/showcase must stay isolated from Studio workspace, tour, math, export, games, accounts, and auth modules so sign-in.html never bundles private Studio code.",
    },
  ],
  [
    "sign-in-main.tsx",
    {
      allowed: ["auth", "styles.css"],
      blockedPackages: [],
      message: "The sign-in entry may import only auth and styles from Studio.",
    },
  ],
  [
    "connect-main.tsx",
    {
      allowed: ["brand.tsx", "styles.css"],
      blockedPackages: studioPrivatePackages,
      message:
        "The public OpenRouter return page may import only the brand and styles, so connect.html never bundles private Studio code.",
    },
  ],
]);

export const testFileGlob = "**/*.test.{ts,tsx}";
export const testSupportFiles = [
  "test-setup.ts",
  "auth/location-stub.ts",
  "tour/test-helpers.ts",
];

export const isFolder = (name) => !name.includes(".");

export function allowsImport(owner, target) {
  // The brand component and its SVG are one unit, also used by the HTML entries.
  if (owner === "brand.tsx" && target === "emotiona.svg") return true;
  if (owner === target) return true;
  const isolated = isolatedModules.get(owner);
  if (isolated) return isolated.allowed.includes(target);
  const from = moduleLayers.get(owner);
  const to = moduleLayers.get(target);
  return from != null && to != null && to < from;
}

export const escapeRegex = (name) =>
  name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

function sourcePattern(names) {
  const folders = names.filter(isFolder).map(escapeRegex);
  const roots = names
    .filter((name) => !isFolder(name))
    .map((name) => escapeRegex(name.replace(/\.tsx$/u, "")));
  const alternatives = [`(?:${folders.join("|")})(?:/|$)`];
  if (roots.length) {
    alternatives.push(`(?:${roots.join("|")})\\.(?:ts|tsx|css)$`);
  }
  return new RegExp(`(?:^|/)src/(?:${alternatives.join("|")})`, "u");
}

export const verifierPrivateFolders = [...moduleLayers.keys()].filter(
  (name) => isFolder(name) && !allowsImport("verifier", name),
);
export const verifierPrivateRoots = [
  "main.tsx",
  "sign-in-main.tsx",
  "connect-main.tsx",
];
export const verifierPrivateSourcePattern = sourcePattern([
  ...verifierPrivateFolders,
  ...verifierPrivateRoots,
]);
export const signInPrivateSourcePattern = sourcePattern(
  [...moduleLayers].flatMap(([name, layer]) =>
    isFolder(name) && layer !== null && layer >= moduleLayers.get("model")
      ? [name]
      : [],
  ),
);
