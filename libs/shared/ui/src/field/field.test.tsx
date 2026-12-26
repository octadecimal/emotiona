import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { expect, it } from "vitest";
import { Field, SelectField, TextAreaField, fieldClassName } from "./index.ts";

it("adds the caller's classes", () => {
  expect(fieldClassName()).toBe("ui-field");
  expect(fieldClassName("extra")).toBe("ui-field extra");
});

it("passes attributes and the ref to the input", async () => {
  const ref = createRef<HTMLInputElement>();
  render(
    <Field
      ref={ref}
      type="password"
      aria-label="Password"
      aria-invalid="true"
    />,
  );
  const input = screen.getByLabelText("Password");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveClass("ui-field");
  expect(ref.current).toBe(input);
  await userEvent.type(input, "test");
  expect(input).toHaveValue("test");
});

it("has a select and a text area", () => {
  render(
    <>
      <SelectField aria-label="Mode" defaultValue="two">
        <option value="one">One</option>
        <option value="two">Two</option>
      </SelectField>
      <TextAreaField aria-label="Notes" rows={3} />
    </>,
  );
  expect(screen.getByRole("combobox", { name: "Mode" })).toHaveClass(
    "ui-field",
  );
  expect(screen.getByRole("combobox", { name: "Mode" })).toHaveValue("two");
  expect(screen.getByRole("textbox", { name: "Notes" })).toHaveAttribute(
    "rows",
    "3",
  );
});
