import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import {
  Panel,
  PanelBody,
  PanelFooter,
  PanelHeader,
  panelClassName,
} from "./index.ts";

it("names each part and the caller's classes", () => {
  expect(panelClassName()).toBe("ui-panel");
  expect(panelClassName({ part: "footer", className: "extra" })).toBe(
    "ui-panel-footer extra",
  );
});

it("builds a panel with a header, body and footer", () => {
  const ref = createRef<HTMLElement>();
  render(
    <Panel ref={ref} aria-label="Results">
      <PanelHeader>Header</PanelHeader>
      <PanelBody>Body</PanelBody>
      <PanelFooter>Footer</PanelFooter>
    </Panel>,
  );
  const panel = screen.getByRole("region", { name: "Results" });
  expect(panel).toHaveClass("ui-panel");
  expect(ref.current).toBe(panel);
  expect(screen.getByText("Header")).toHaveClass("ui-panel-header");
  expect(screen.getByText("Body")).toHaveClass("ui-panel-body");
  expect(screen.getByText("Footer")).toHaveClass("ui-panel-footer");
});
