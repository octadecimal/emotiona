/* What the rule tests read. They walk the folders, so a new part is covered
   without an edit. */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import postcss, { type Root } from "postcss";
import ts from "typescript";

export const source = import.meta.dirname;

function files(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((path) => path.split(sep).join("/"))
    .sort();
}

/** The style sheets under src, as paths from src. */
export function styleSheets(): string[] {
  return files(source).filter((path) => path.endsWith(".css"));
}

/** The TypeScript under src and .storybook, without the tests. */
export function scripts(): string[] {
  const storybook = resolve(source, "../.storybook");
  return [
    ...files(source),
    ...files(storybook).map((path) => `../.storybook/${path}`),
  ].filter(
    (path) =>
      /\.tsx?$/u.test(path) && !/\.test\.tsx?$|(^|\/)rules\.ts$/u.test(path),
  );
}

export function text(path: string): string {
  return readFileSync(join(source, path), "utf8");
}

export function read(path: string): Root {
  return postcss.parse(text(path), { from: path });
}

const comparisons = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/** The text a value can be made of. Conditions are not part of it. */
function literals(node: ts.Node): string[] {
  const all = (...nodes: (ts.Node | undefined)[]) =>
    nodes.flatMap((child) => (child ? literals(child) : []));
  if (ts.isTypeNode(node) || ts.isThrowStatement(node)) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.flatMap((span) => [
        ...literals(span.expression),
        // What touches a substitution ends the name the substitution began.
        span.literal.text.replace(/^\S+/u, ""),
      ]),
    ];
  }
  if (ts.isConditionalExpression(node)) {
    return all(node.whenTrue, node.whenFalse);
  }
  if (ts.isBinaryExpression(node)) {
    if (comparisons.has(node.operatorToken.kind)) return [];
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return literals(node.right);
    }
  }
  if (ts.isIfStatement(node)) {
    return all(node.thenStatement, node.elseStatement);
  }
  if (ts.isCaseClause(node)) return all(...node.statements);
  // Options passed to a call, such as a variant, are not text of the result.
  if (ts.isCallExpression(node)) {
    return all(
      node.expression,
      ...node.arguments.filter((a) => !ts.isObjectLiteralExpression(a)),
    );
  }
  const found: string[] = [];
  ts.forEachChild(node, (child) => {
    found.push(...literals(child));
  });
  return found;
}

/** The literals in the values of the names that match. */
function valuesOf(path: string, code: string, names: RegExp): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    let name: ts.Node | undefined;
    let value: ts.Node | undefined;
    if (
      ts.isJsxAttribute(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isVariableDeclaration(node)
    ) {
      [name, value] = [node.name, node.initializer];
    } else if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
      [name, value] = [node.name, node.body];
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)
    ) {
      [name, value] = [node.left.name, node.right];
    }
    if (name && value && names.test(name.getText())) {
      // A function's parameters are not its result.
      const result =
        ts.isArrowFunction(value) || ts.isFunctionExpression(value)
          ? value.body
          : value;
      found.push(...literals(result));
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true));
  return found;
}

/** What className values and functions named ...ClassName can produce. */
export function classLiterals(path: string, code: string): string[] {
  return valuesOf(path, code, /^["']?className["']?$|(?:ClassName|Classes)$/u);
}

/** What the values of color-taking style properties can produce. */
export function colorLiterals(path: string, code: string): string[] {
  return valuesOf(
    path,
    code,
    /color|background|fill|stroke|border|outline|shadow|decoration/iu,
  );
}
