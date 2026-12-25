import { build } from "vite";
import type { Manifest } from "vite";
import { expect, it } from "vitest";

const logoFile = /^assets\/emotiona-[\w-]+\.svg$/u;

async function buildManifest(input?: string): Promise<Manifest> {
  const result = await build({
    mode: "production",
    logLevel: "silent",
    build: {
      write: false,
      ...(input && { rollupOptions: { input } }),
    },
  });
  if (Array.isArray(result) || !("output" in result))
    throw new Error("Expected one Studio build output.");
  const manifest = result.output.find(
    (file) => file.fileName === ".vite/manifest.json",
  );
  if (manifest?.type !== "asset" || typeof manifest.source !== "string")
    throw new Error("Studio build did not emit a manifest.");
  return JSON.parse(manifest.source) as Manifest;
}

it("emits the Brand SVG as a file when no HTML entry has loaded it first", async () => {
  const manifest = await buildManifest("src/brand.tsx");
  expect(manifest["src/brand.tsx"]?.assets).toEqual(
    expect.arrayContaining([expect.stringMatching(logoFile)]),
  );
});

it("includes the emitted logo in the production sign-in manifest closure", async () => {
  const manifest = await buildManifest();
  expect(manifest["sign-in.html"]?.isEntry).toBe(true);
  const files = new Set<string>();
  const visited = new Set<string>();
  const pending = ["sign-in.html"];
  while (pending.length > 0) {
    const key = pending.pop()!;
    if (visited.has(key)) continue;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing sign-in manifest dependency ${key}.`);
    for (const file of [
      chunk.file,
      ...(chunk.css ?? []),
      ...(chunk.assets ?? []),
    ])
      files.add(file);
    pending.push(...(chunk.imports ?? []));
  }
  expect([...files].filter((file) => logoFile.test(file))).toHaveLength(1);
});
