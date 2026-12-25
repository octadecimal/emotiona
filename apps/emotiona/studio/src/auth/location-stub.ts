import { vi } from "vitest";

// Replaces window.location with a fake reading a mutable URL, so tests can
// observe full navigations without jsdom attempting them.
export function stubLocation(url: string) {
  const current = new URL(url, "http://emotiona.test");
  const assign = vi.fn();
  const replace = vi.fn();
  vi.stubGlobal("location", {
    get pathname() {
      return current.pathname;
    },
    get search() {
      return current.search;
    },
    assign,
    replace,
  });
  return { assign, replace };
}
