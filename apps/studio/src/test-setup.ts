import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no viewport to scroll when the router changes pages.
if (typeof window !== "undefined") {
  Object.defineProperty(window, "scrollTo", {
    value: () => undefined,
    writable: true,
    configurable: true,
  });
  afterEach(cleanup);
}
