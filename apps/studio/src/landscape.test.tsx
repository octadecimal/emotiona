import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { Landscape } from "./landscape";

test("uses C2 by default even in the animated Welcome frame", () => {
  const { container } = render(<Landscape animated />);

  expect(container.querySelector(".ridge-meteor")).not.toBeInTheDocument();
  expect(
    container.querySelector('[data-landscape="c2"] > svg'),
  ).toBeInTheDocument();
});
