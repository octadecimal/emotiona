import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const source = join(import.meta.dirname, "..");

const overlayExports: Readonly<Record<string, readonly string[]>> = {
  "@radix-ui/react-dialog": ["Root"],
  "@radix-ui/react-alert-dialog": ["Root"],
  "@radix-ui/react-popover": ["Root"],
  "@slotbench/ui/dialog": ["Dialog", "ConfirmDialog"],
  "@slotbench/ui/menu": ["Menu"],
};

function opensOverlay(file: string, code: string): boolean {
  const syntax = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
  const tags = new Set<string>();
  for (const statement of syntax.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue;
    const exports = overlayExports[statement.moduleSpecifier.text];
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (!exports || clause?.isTypeOnly || !bindings) continue;
    if (ts.isNamespaceImport(bindings)) {
      for (const name of exports) tags.add(`${bindings.name.text}.${name}`);
    } else {
      for (const binding of bindings.elements) {
        if (
          !binding.isTypeOnly &&
          exports.includes((binding.propertyName ?? binding.name).text)
        )
          tags.add(binding.name.text);
      }
    }
  }
  function hasTag(node: ts.Node): boolean {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      tags.has(node.tagName.getText(syntax))
    )
      return true;
    return ts.forEachChild(node, hasTag) ?? false;
  }
  // Studio wrappers get checked in their own files where they render the root.
  return tags.size > 0 && hasTag(syntax);
}

/** Files whose overlays close with Back or Forward without `useDismissable`. */
const elsewhere: Readonly<Record<string, string>> = {
  "accounts/accounts-page.tsx": "Unmounts with the account page",
  "accounts/inspector.tsx": "Unmounts with the account page",
  "release-history/release-update.tsx": "Must stay until Studio reloads",
  "release-history/release-version.tsx": "Unmounts with the menu that holds it",
  "stage-kit/preferences-menu.tsx": "The shell closes it",
  "studio/new-game.tsx": "Unmounts with Home, and the host closes it",
  "studio/saved-history/saved-chooser.tsx": "Unmounts with Home",
  "studio/saved-history/share-frame.tsx": "Its owners close it",
  "studio/shell/account-menu.tsx": "The shell closes it",
  "studio/shell/draft-menu.tsx": "The shell closes it",
  "studio/shell/inspector.tsx":
    "The shell closes it, or holds Back for an unapplied edit",
  "studio/shell/jump-palette.tsx": "The shell closes it",
  "studio/workflow-help.tsx": "The shell closes it",
};

it("closes every dialog and popover over a draft on Back or Forward", () => {
  const files = readdirSync(source, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"));
  const open = files.filter((file) =>
    opensOverlay(file, readFileSync(join(source, file), "utf8")),
  );
  // Without this the check below would pass on nothing.
  expect(open.length).toBeGreaterThan(15);
  const unhandled = open.filter(
    (file) =>
      !readFileSync(join(source, file), "utf8").includes("useDismissable("),
  );
  expect(unhandled.sort()).toEqual(Object.keys(elsewhere).sort());
});
