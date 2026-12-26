import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("directs JSX class lists to the shared parts and allows Studio's classes", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { Linter } from "eslint";
        import config from "./eslint.config.mjs";

        const rule = config.find((entry) => entry.plugins?.studio);
        const linter = new Linter();
        const samples = [
          '<button className="button" />',
          '<section className={\`layout ${"ui-panel"}\`} />',
          '<button className={busy ? "button-secondary" : "layout"} />',
          'const classes = ["layout", "ui-menu"]; <div className={classes.join(" ")} />;',
          'const classes = ["layout"]; classes.push("ui-field"); <div className={classes.join(" ")} />;',
          '<div className="ui-heading account-row-button ui-panel-note org w3" />',
          '<Button className={buttonClassName({ className: "account-row-button" })} />',
          '<div className={kind === "button" && "account-row-button"} />',
          '<button title="button" />',
          'function getStyle() { return "ui-menu"; } <div className={getStyle()} />',
          'export const listStyle = "ui-panel";',
          '<ConnectionStrip hostClassName="button" />',
          '<div className={styleFor("button")} />',
          '<div className={map.get("button")} />',
          '<div className={styles["button"]} />',
          'const selector = ".ui-menu";',
          'const primary = [state ? "button" : "layout"]; <Control hostClassName={primary.join(" ")} />',
        ];
        console.log(JSON.stringify(samples.map((code) =>
          linter.verify(code, {
            plugins: rule.plugins,
            rules: rule.rules,
            languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
          }).map(({ message }) => message)
        )));
      `,
    ],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
    },
  );
  expect(JSON.parse(output)).toEqual([
    [
      'Use the @slotbench/ui/button part or its class function in place of "button".',
    ],
    [
      'Use the @slotbench/ui/panel part or its class function in place of "ui-panel".',
    ],
    [
      'Use the @slotbench/ui/button part or its class function in place of "button-secondary".',
    ],
    [
      'Use the @slotbench/ui/menu part or its class function in place of "ui-menu".',
    ],
    [
      'Use the @slotbench/ui/field part or its class function in place of "ui-field".',
    ],
    [],
    [],
    [],
    [],
    [
      'Use the @slotbench/ui/menu part or its class function in place of "ui-menu".',
    ],
    [
      'Use the @slotbench/ui/panel part or its class function in place of "ui-panel".',
    ],
    [
      'Use the @slotbench/ui/button part or its class function in place of "button".',
    ],
    [],
    [],
    [],
    [],
    [
      'Use the @slotbench/ui/button part or its class function in place of "button".',
    ],
  ]);
}, 30_000);
