import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// jsdom has no viewport to scroll when the router changes pages.
if (typeof window !== "undefined") {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  afterEach(cleanup);
}
