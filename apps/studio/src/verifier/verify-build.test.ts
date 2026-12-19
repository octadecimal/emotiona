import { resolve } from "node:path";
import { build } from "vite";
import type { Manifest } from "vite";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..").replaceAll(
  "\\",
  "/",
);

const STUDIO_PRIVATE_SOURCE_PATTERN =
  /(?:^|\/)(?:accounts|analysis|auth|buckets|compare|export|games|generation|help|legacy-conversion|library|optimize|overview|playback|playtest|preferences|preview|reels|release-history|replay|round-contract|round-player|showcase|studio-preview|symbols|targets|tour|tour-v1)(?:\/|$)|(?:^|\/)(?:dialogs|landscape|main|service-transport|session|sign-in-main|skyline-art|studio|studio-navigation|views|workspace|workspace-header|workspace-run-dock)\.(?:ts|tsx|css)$/u;

const STUDIO_PRIVATE_PACKAGES = [
  "@tanstack/react-router",
  "@hookstate/core",
  "react-joyride",
  "ajv",
];

interface BuiltChunkInfo {
  readonly code: string;
  readonly moduleIds: readonly string[];
  readonly dynamicImports: readonly string[];
}

async function buildProductionOutputs(): Promise<{
  manifest: Manifest;
  chunksByFile: ReadonlyMap<string, BuiltChunkInfo>;
}> {
  const result = await build({
    mode: "production",
    logLevel: "silent",
    build: { write: false },
  });
  if (Array.isArray(result) || !("output" in result)) {
    throw new Error("Expected one Studio build output.");
  }
  const manifestAsset = result.output.find(
    (file) => file.fileName === ".vite/manifest.json",
  );
  if (
    manifestAsset?.type !== "asset" ||
    typeof manifestAsset.source !== "string"
  ) {
    throw new Error("Studio build did not emit .vite/manifest.json.");
  }
  const chunksByFile = new Map<string, BuiltChunkInfo>();
  for (const item of result.output) {
    if (item.type === "chunk") {
      chunksByFile.set(item.fileName, {
        code: item.code,
        moduleIds: [...item.moduleIds],
        dynamicImports: [...item.dynamicImports],
      });
    }
  }
  return {
    manifest: JSON.parse(manifestAsset.source) as Manifest,
    chunksByFile,
  };
}

describe("verify.html production build isolation", () => {
  it("emits verify.html as an entry whose static import closure leaks zero Studio private chunks and inlines sample archives", async () => {
    const { manifest, chunksByFile } = await buildProductionOutputs();
    const verifyEntry = manifest["verify.html"];
    const indexEntry = manifest["index.html"];
    expect(verifyEntry?.isEntry).toBe(true);
    expect(indexEntry?.isEntry).toBe(true);

    const visited = new Set<string>();
    const closureKeys: string[] = [];
    const closureFiles = new Set<string>();
    const pending = ["verify.html"];

    while (pending.length > 0) {
      const key = pending.pop()!;
      if (visited.has(key)) continue;
      visited.add(key);
      closureKeys.push(key);
      const chunk = manifest[key];
      if (!chunk) {
        throw new Error(`Missing verify.html manifest dependency ${key}.`);
      }
      closureFiles.add(chunk.file);
      for (const css of chunk.css ?? []) closureFiles.add(css);
      for (const asset of chunk.assets ?? []) closureFiles.add(asset);
      for (const imp of chunk.imports ?? []) pending.push(imp);
    }

    // verify.html must never statically import Studio's authenticated entry or its private modules.
    expect(visited.has("index.html")).toBe(false);
    expect(visited.has("sign-in.html")).toBe(false);
    expect(closureFiles.has(indexEntry!.file)).toBe(false);

    for (const key of closureKeys) {
      const chunk = manifest[key]!;
      expect(
        (chunk.dynamicImports ?? []).length,
        `verify.html closure chunk ${key} must not have dynamicImports`,
      ).toBe(0);
      expect(
        STUDIO_PRIVATE_SOURCE_PATTERN.test(key),
        `verify.html closure unexpectedly imported private key ${key}`,
      ).toBe(false);
      if (chunk.src) {
        expect(
          STUDIO_PRIVATE_SOURCE_PATTERN.test(chunk.src),
          `verify.html closure unexpectedly imported private src ${chunk.src}`,
        ).toBe(false);
      }
    }

    // No JS chunk in verify.html's static closure may reference Studio-only modules, runtime packages, or authenticated API paths.
    for (const file of closureFiles) {
      const builtChunk = chunksByFile.get(file);
      if (builtChunk === undefined) continue;
      expect(
        builtChunk.dynamicImports,
        `${file} must not emit dynamic imports`,
      ).toEqual([]);
      for (const moduleId of builtChunk.moduleIds) {
        const normalizedId = moduleId.replaceAll("\\", "/");
        const repoRelativeId = normalizedId.startsWith(`${REPO_ROOT}/`)
          ? normalizedId.slice(REPO_ROOT.length + 1)
          : normalizedId;
        expect(
          STUDIO_PRIVATE_SOURCE_PATTERN.test(repoRelativeId),
          `${file} unexpectedly bundled private module ${repoRelativeId}`,
        ).toBe(false);
        for (const pkg of STUDIO_PRIVATE_PACKAGES) {
          expect(
            repoRelativeId,
            `${file} unexpectedly bundled private package ${pkg} (${repoRelativeId})`,
          ).not.toContain(pkg);
        }
      }
      for (const pkg of STUDIO_PRIVATE_PACKAGES) {
        expect(
          builtChunk.code,
          `${file} should not bundle ${pkg}`,
        ).not.toContain(pkg);
      }
      expect(
        builtChunk.code,
        `${file} should not reference /api/auth/login`,
      ).not.toContain("/api/auth/login");
      expect(
        builtChunk.code,
        `${file} should not reference /api/games`,
      ).not.toContain("/api/games");
    }

    // Bundled sample `.tar` fixtures must be inlined into JS so zero external `.tar` assets are fetched.
    const externalTarAssets = [...closureFiles].filter((file) =>
      file.endsWith(".tar"),
    );
    expect(externalTarAssets).toEqual([]);
  });
});
