import eslint from "@eslint/js";
import { readFileSync } from "node:fs";
import { productBoundaries } from "@slotbench/lint/product-boundaries";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import {
  allowsImport,
  escapeRegex,
  isFolder,
  isolatedModules,
  moduleLayers,
  testFileGlob,
  testSupportFiles,
  verifierPrivateFolders,
  verifierPrivateRoots,
} from "./module-layers.mjs";

const sharedStyles = new URL(
  "../../../libs/shared/ui/src/styles.css",
  import.meta.url,
);
const partClasses = new Map();
for (const [, path, part] of readFileSync(sharedStyles, "utf8").matchAll(
  /@import "(\.\/([\w-]+)\/[^"]+\.css)";/gu,
)) {
  const css = readFileSync(new URL(path, sharedStyles), "utf8").replace(
    /\/\*[\s\S]*?\*\//gu,
    "",
  );
  for (const [, selector] of css.matchAll(/([^{}]+)\{/gu)) {
    for (const [, name] of selector
      .replace(/\[[^\]]*\]/gu, "")
      .matchAll(/\.([a-z][\w-]*)/gu)) {
      if (!partClasses.has(name)) partClasses.set(name, part);
    }
  }
}

const sharedPartClasses = {
  meta: {
    schema: [],
    messages: {
      shared:
        'Use the @slotbench/ui/{{part}} part or its class function in place of "{{name}}".',
    },
  },
  create(context) {
    const seen = new Set();
    function report(node, name) {
      const part = partClasses.get(name);
      if (part)
        context.report({ node, messageId: "shared", data: { name, part } });
    }

    function hasClass(node, predicate) {
      const value = node.type === "Literal" ? node.value : node.value.cooked;
      return typeof value === "string" && value.split(/\s+/u).some(predicate);
    }

    function checkPart(node) {
      for (const name of partClasses.keys()) {
        if (name !== "button" && hasClass(node, (token) => token === name))
          report(node, name);
      }
    }

    function check(node) {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (node.type === "Literal" || node.type === "TemplateElement") {
        if (hasClass(node, (name) => name === "button")) report(node, "button");
        return;
      }
      if (node.type === "Identifier") {
        let scope = context.sourceCode.getScope(node);
        while (scope) {
          const variable = scope.set.get(node.name);
          if (variable) {
            for (const def of variable.defs) {
              if (def.type === "Variable") check(def.node.init);
            }
            for (const reference of variable.references) {
              if (reference.isWrite()) check(reference.writeExpr);
              const member = reference.identifier.parent;
              if (
                member.type === "MemberExpression" &&
                !member.computed &&
                member.property.name === "push" &&
                member.parent.type === "CallExpression" &&
                member.parent.callee === member
              ) {
                member.parent.arguments.forEach(check);
              }
            }
            break;
          }
          scope = scope.upper;
        }
        return;
      }
      if (node.type === "ConditionalExpression") {
        check(node.consequent);
        check(node.alternate);
        return;
      }
      if (node.type === "LogicalExpression" && node.operator === "&&") {
        check(node.right);
        return;
      }
      if (node.type === "BinaryExpression" && node.operator !== "+") return;
      if (node.type === "MemberExpression") return;
      if (node.type === "Property") {
        if (node.key.name === "className" || node.key.value === "className")
          check(node.value);
        return;
      }
      if (node.type === "CallExpression") {
        const callee = node.callee;
        if (callee.type === "Identifier" && /ClassName$/u.test(callee.name)) {
          node.arguments.forEach(check);
        } else if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          ["join", "filter", "concat"].includes(callee.property.name)
        ) {
          check(callee.object);
          if (callee.property.name === "concat") node.arguments.forEach(check);
        }
        return;
      }
      for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
        const children = node[key];
        if (Array.isArray(children)) children.forEach(check);
        else check(children);
      }
    }
    return {
      Literal: checkPart,
      TemplateElement: checkPart,
      "JSXAttribute[name.name=/^(className|.*ClassName)$/]"(node) {
        check(node.value);
      },
      "Property[key.name=/^(className|.*ClassName)$/], Property[key.value=/^(className|.*ClassName)$/]"(
        node,
      ) {
        check(node.value);
      },
    };
  },
};

const legacyFolderGlobs = (folders) =>
  folders.flatMap((folder) => [
    `./${folder}`,
    `./${folder}/*`,
    `./${folder}/**`,
    `../${folder}`,
    `../${folder}/*`,
    `../${folder}/**`,
    `**/${folder}/**`,
  ]);

function importRules(owner) {
  const folder = isFolder(owner);
  const policy = isolatedModules.get(owner);
  const blocked = [...moduleLayers.keys()].filter(
    (target) => !allowsImport(owner, target),
  );
  const targets = blocked.map((target) =>
    target.endsWith(".tsx")
      ? `${escapeRegex(target.slice(0, -4))}(?:\\.tsx?)?`
      : escapeRegex(target),
  );
  const relativePrefix = folder ? "(?:\\.\\./)+" : "\\./";
  const patterns = [
    {
      regex: `^(?:${relativePrefix}|/src/)(?:${targets.join("|")})(?:[/?#]|$)`,
      caseSensitive: true,
      message:
        policy?.message ??
        "Studio folders may import only from their own folder and lower layers. See module-layers.mjs.",
    },
  ];

  if (policy) {
    // Keep the public bundle guards, including their path globs and package subpaths.
    const group = policy.blockedPackages.length
      ? [
          ...legacyFolderGlobs(verifierPrivateFolders),
          // The Rust export crate's fixtures, not Studio's export folder.
          "!**/libs/emotiona/export/**",
          ...verifierPrivateRoots.flatMap((root) =>
            ["./", "../"].flatMap((prefix) =>
              ["", ".ts", ".tsx"].map(
                (extension) => prefix + root.slice(0, -4) + extension,
              ),
            ),
          ),
          ...policy.blockedPackages.flatMap((pkg) => [pkg, `${pkg}/*`]),
          ...(owner === "grid-motion"
            ? [
                "./verifier*",
                "./verifier/**",
                "../verifier*",
                "../verifier/**",
                "**/verifier/**",
              ]
            : []),
        ]
      : owner === "showcase"
        ? legacyFolderGlobs(blocked.filter(isFolder))
        : [];
    if (group.length) patterns.push({ group, message: policy.message });
  }

  return {
    files: [folder ? `src/${owner}/**/*.{ts,tsx}` : `src/${owner}`],
    ...(policy
      ? {}
      : {
          ignores: [
            `src/${testFileGlob}`,
            ...testSupportFiles.map((f) => `src/${f}`),
          ],
        }),
    rules: { "no-restricted-imports": ["error", { patterns }] },
  };
}

export default defineConfig([
  { ignores: ["dist/**", "playwright-report/**", "test-results/**"] },
  productBoundaries("emotiona"),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommendedTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  ...[...moduleLayers.keys()]
    .filter((name) => isFolder(name) || name.endsWith(".tsx"))
    .map(importRules),
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.{test,spec}.{ts,tsx}",
      ...testSupportFiles.map((f) => `src/${f}`),
    ],
    plugins: {
      studio: { rules: { "shared-part-classes": sharedPartClasses } },
    },
    rules: { "studio/shared-part-classes": "error" },
  },
  {
    files: ["src/grid-motion/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message:
            "src/grid-motion must not use dynamic imports so /verify bundles it statically.",
        },
      ],
    },
  },
]);
