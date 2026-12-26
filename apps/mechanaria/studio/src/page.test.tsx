import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Page } from "./page.tsx";

it("is a blank page with the studio's name", () => {
  render(<Page />);
  const main = screen.getByRole("main", { name: "Mechanaria studio" });
  expect(main.childElementCount).toBe(0);
});
