// Temporary migration tool. Slice 10 removes it after the last Studio conversion.
// Run with explicit TSX files. Review the reported locations before committing.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(
  new URL("../apps/emotiona/studio/package.json", import.meta.url),
);
const ts = require("typescript");

const oldButtons = {
  "studio-preview-soft": "quiet",
  "studio-preview-primary": "primary",
  "studio-preview-outline": "secondary",
};
const panelTags = {
  panel: ["section", "Panel"],
  header: ["div", "PanelHeader"],
  body: ["div", "PanelBody"],
  footer: ["div", "PanelFooter"],
};
const fieldTags = {
  input: "Field",
  select: "SelectField",
  textarea: "TextAreaField",
};
const text = (name, value) => `${name}: ${JSON.stringify(value)}`;

function classify(tag, classes, label, hasLabel, trigger) {
  const panel = classes.find((name) =>
    /^ui-panel(?:-(header|body|footer))?$/u.test(name),
  );
  const old = classes.filter((name) => Object.hasOwn(oldButtons, name));
  const button = classes.includes("button") || old.length > 0;
  const parts = [
    button,
    panel,
    classes.includes("ui-field"),
    classes.includes("ui-chip"),
    classes.includes("ui-toggle"),
  ].filter(Boolean);
  if (parts.length === 0) return undefined;
  if (parts.length !== 1) return "multiple shared parts";

  let part;
  let component;
  let helper;
  let positional = false;
  const options = [];
  const consumed = new Set();
  if (button) {
    part = "button";
    helper = "buttonClassName";
    const variants = classes.filter((name) =>
      /^button-(primary|secondary|danger)$/u.test(name),
    );
    if (
      old.length + variants.length > 1 ||
      (old.length && classes.includes("button"))
    ) {
      return "multiple button variants";
    }
    const variant = old.length ? oldButtons[old[0]] : variants[0]?.slice(7);
    if (variant && variant !== "quiet") options.push(text("variant", variant));
    if (old.length || classes.includes("button-wrap"))
      options.push("wrap: true");
    if (classes.includes("button-small")) options.push(text("size", "small"));
    const icon = classes.includes("button-icon");
    if (tag === "button" && !trigger && (!icon || label)) {
      component = icon ? "IconButton" : "Button";
    } else if (icon) {
      options.push("icon: true");
    }
    [
      "button",
      "button-wrap",
      "button-small",
      "button-icon",
      ...old,
      ...variants,
    ].forEach((name) => consumed.add(name));
  } else if (panel) {
    part = "panel";
    helper = "panelClassName";
    const kind = panel.slice(9) || "panel";
    const [element, name] = panelTags[kind];
    if (tag === element && !trigger) component = name;
    else if (kind !== "panel") options.push(text("part", kind));
    consumed.add(panel);
  } else if (classes.includes("ui-chip")) {
    part = "chip";
    helper = "chipClassName";
    if (tag === "span" && !trigger) component = "Chip";
    const variants = classes.filter((name) =>
      /^ui-chip-(good|attention|danger|outline)$/u.test(name),
    );
    if (variants.length > 1) return "multiple chip variants";
    if (variants[0]) options.push(text("variant", variants[0].slice(8)));
    ["ui-chip", ...variants].forEach((name) => consumed.add(name));
  } else {
    part = classes.includes("ui-field") ? "field" : "toggle";
    helper = `${part}ClassName`;
    positional = true;
    if (part === "field" && !trigger && Object.hasOwn(fieldTags, tag))
      component = fieldTags[tag];
    consumed.add(`ui-${part}`);
  }

  const extra = classes.filter((name) => !consumed.has(name)).join(" ");
  if (extra && !positional) options.push(text("className", extra));
  if (component && positional && extra) options.push(text("className", extra));
  const props = options.map((option) => {
    const index = option.indexOf(": ");
    const key = option.slice(0, index);
    const value = option.slice(index + 2);
    return value === "true" ? key : `${key}=${value}`;
  });
  if (component === "IconButton" && hasLabel) props.push(`label=${label}`);
  const args = positional
    ? extra
      ? JSON.stringify(extra)
      : ""
    : options.length
      ? `{ ${options.join(", ")} }`
      : "";
  return { part, component, helper, props: props.join(" "), args };
}

function migrate(file, source) {
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  assert.equal(tree.parseDiagnostics.length, 0, `Cannot parse ${file}`);
  const edits = [];
  const skipped = [];
  const used = new Map();
  const bindings = new Set();
  const imports = new Map();
  const edit = (node, replacement) =>
    edits.push([node.getStart(tree), node.end, replacement]);

  for (const statement of tree.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue;
    const clause = statement.importClause;
    if (clause?.name) bindings.add(clause.name.text);
    const names = clause?.namedBindings;
    if (!names) continue;
    if (ts.isNamespaceImport(names)) bindings.add(names.name.text);
    else {
      for (const entry of names.elements) bindings.add(entry.name.text);
      if (!clause.isTypeOnly)
        imports.set(statement.moduleSpecifier.text, names);
    }
  }
  for (const statement of tree.statements) {
    if (ts.isImportDeclaration(statement)) continue;
    if (statement.name && ts.isIdentifier(statement.name))
      bindings.add(statement.name.text);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name))
          bindings.add(declaration.name.text);
      }
    }
  }

  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      const attrs = node.attributes.properties;
      const attr = (name) =>
        attrs.find(
          (item) => ts.isJsxAttribute(item) && item.name.getText(tree) === name,
        );
      const classes = attr("className");
      const refuse = (reason) =>
        skipped.push(
          `${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} <${tag}> ${reason}`,
        );
      if (classes?.initializer && ts.isStringLiteral(classes.initializer)) {
        const label = attr("aria-label");
        const parent = ts.isJsxElement(node.parent)
          ? node.parent.parent
          : node.parent;
        const trigger =
          ts.isJsxElement(parent) &&
          parent.openingElement.attributes.properties.some(
            (item) =>
              ts.isJsxAttribute(item) && item.name.getText(tree) === "asChild",
          );
        const converted = classify(
          tag,
          classes.initializer.text.trim().split(/\s+/u),
          label?.initializer?.getText(tree),
          label !== undefined,
          trigger,
        );
        if (typeof converted === "string") refuse(converted);
        else if (converted) {
          const { part, component, helper, props, args } = converted;
          const path = `@slotbench/ui/${part}`;
          const name = component ?? helper;
          const imported = imports
            .get(path)
            ?.elements.some(
              (entry) =>
                !entry.isTypeOnly &&
                entry.name.text === name &&
                !entry.propertyName,
            );
          if (!/^[a-z][a-z0-9-]*$/u.test(tag)) refuse("component or trigger");
          else if (attrs.some(ts.isJsxSpreadAttribute))
            refuse("spread attribute");
          else if (attr("ref")) refuse("ref attribute");
          else if (bindings.has(name) && !imported)
            refuse(`local name ${name}`);
          else if (
            component &&
            attrs.some(
              (item) =>
                ts.isJsxAttribute(item) &&
                ["variant", "size", "wrap", "label"].includes(
                  item.name.getText(tree),
                ),
            )
          )
            refuse("overlapping component props");
          else {
            if (!imported) {
              const names = used.get(path) ?? new Set();
              names.add(name);
              used.set(path, names);
            }
            if (component) {
              edit(node.tagName, component);
              if (ts.isJsxOpeningElement(node))
                edit(node.parent.closingElement.tagName, component);
              if (component === "IconButton") {
                edits.push([label.getFullStart(), label.end, ""]);
              }
              if (props) edit(classes, props);
              else edits.push([classes.getFullStart(), classes.end, ""]);
            } else {
              edit(classes, `className={${helper}(${args})}`);
            }
          }
        }
      } else if (classes) {
        refuse("computed class");
      } else if (attrs.some(ts.isJsxSpreadAttribute) && /^[a-z]/u.test(tag)) {
        refuse("spread may supply class");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);

  const added = [];
  for (const [path, names] of used) {
    const existing = imports.get(path)?.elements[0];
    const list = [...names].sort().join(", ");
    if (existing)
      edits.push([
        existing.getStart(tree),
        existing.getStart(tree),
        `${list}, `,
      ]);
    else added.push(`import { ${list} } from "${path}";`);
  }
  if (added.length) edits.push([0, 0, `${added.join("\n")}\n`]);
  let output = source;
  for (const [start, end, replacement] of edits.sort(
    ([left], [right]) => right - left,
  )) {
    output = output.slice(0, start) + replacement + output.slice(end);
  }
  return { output, skipped };
}

const files = process.argv.slice(2);
if (files.length === 1 && files[0] === "--self-test") {
  const { output, skipped } = migrate(
    "fixture.tsx",
    `
    <><button className="button button-icon" aria-label={name} type="button" />
    <button className="studio-preview-outline" />
    <main className="ui-panel">Content</main>
    <button className={choice} /><button className="button" {...attrs} />
    <button className="button" ref={ref} /><button className="table-cell" /></>
  `,
  );
  assert.match(output, /<IconButton label=\{name\}\s+type="button"/u);
  assert.match(output, /<Button variant="secondary" wrap/u);
  assert.match(output, /<main className=\{panelClassName\(\)\}>/u);
  assert.match(output, /<button className="table-cell"/u);
  assert.equal(skipped.length, 3);
} else {
  assert(files.length, "Pass TSX files or --self-test");
  for (const file of files) {
    assert(file.endsWith(".tsx"), `Expected a TSX file: ${file}`);
    const source = readFileSync(file, "utf8");
    const { output, skipped } = migrate(file, source);
    if (output !== source) writeFileSync(file, output);
    for (const entry of skipped) console.log(entry);
  }
}
