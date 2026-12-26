import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { FieldError } from "./index.ts";

it("renders an alert with caller attributes only when there is an error", () => {
  const ref = createRef<HTMLParagraphElement>();
  const { rerender } = render(<FieldError />);
  expect(screen.queryByRole("alert")).toBeNull();
  rerender(
    <FieldError id="error" className="extra" ref={ref}>
      Enter a number.
    </FieldError>,
  );
  const alert = screen.getByRole("alert");
  expect(alert).toHaveClass("ui-field-error", "extra");
  expect(alert).toHaveAttribute("id", "error");
  expect(alert).toHaveTextContent("Enter a number.");
  expect(ref.current).toBe(alert);
});
