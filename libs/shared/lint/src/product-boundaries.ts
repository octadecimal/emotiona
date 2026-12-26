import { readCachedProjectGraph } from "@nx/devkit";
import nx from "@nx/eslint-plugin";
import { defineConfig } from "eslint/config";

/**
 * Lint settings that keep a project to its own product and the shared libraries.
 * Give the project's `product:` tag without the prefix, as in `productBoundaries("site")`.
 */
export function productBoundaries(product: string) {
  // Without a project graph Nx's rule passes everything, so fail instead. Nx always
  // has one when it runs a target.
  readCachedProjectGraph();

  const own = `product:${product}`;
  return defineConfig({
    extends: [nx.configs["flat/base"]],
    rules: {
      "@nx/enforce-module-boundaries": [
        "error",
        {
          // Nx refuses every import by path from another project. Some projects read
          // files that no package exports, such as test fixtures, so a path into the
          // same product, a shared library or scripts/ci passes, unless it leaves again.
          allow: [
            `^(\\.\\./)+((apps|libs|docs)/(${product}|shared)|scripts/ci)/(?!.*\\.\\./)`,
          ],
          depConstraints: [
            {
              sourceTag: own,
              onlyDependOnLibsWithTags: [own, "product:shared"],
            },
          ],
        },
      ],
    },
  });
}
