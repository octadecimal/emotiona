import { cleanup, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const finish = "/api/studio/chat/openrouter/finish";

/** Opens the return page at `query`, with `answer` as the service's. */
async function open(query: string, answer: () => Promise<Response>) {
  window.history.replaceState(null, "", `/connect/openrouter${query}`);
  const addresses: string[] = [];
  const fetch = vi.fn<(path: string, init: RequestInit) => Promise<Response>>(
    () => {
      addresses.push(window.location.href);
      return answer();
    },
  );
  vi.stubGlobal("fetch", fetch);
  await import("./connect-main");
  return { fetch, addresses };
}

const result = (value: string) => () =>
  Promise.resolve(Response.json({ result: value }));

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("OpenRouter return page", () => {
  it("takes the code out of the address, then sends it once from our own site", async () => {
    const { fetch, addresses } = await open(
      "?state=the-state&code=the-code",
      result("connected"),
    );
    expect(
      await screen.findByRole("heading", { name: "OpenRouter is connected" }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Close this tab and go back to Studio.",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    const [path, init] = fetch.mock.calls[0]!;
    expect(path).toBe(finish);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      code: "the-code",
      state: "the-state",
    });
    expect(addresses).toEqual([`${window.location.origin}/connect/openrouter`]);
    expect(document.body.innerHTML).not.toContain("the-code");
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("reports a return without a code", async () => {
    const { fetch } = await open("?error=access_denied", result("refused"));
    expect(
      await screen.findByRole("heading", { name: "Not connected" }),
    ).toBeVisible();
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({
      code: null,
      state: null,
    });
  });

  it("asks a signed-out visitor to sign in and start again", async () => {
    await open("?code=the-code&state=s", () =>
      Promise.resolve(Response.json({}, { status: 401 })),
    );
    expect(
      await screen.findByRole("heading", { name: "Sign in to connect" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in",
    );
  });

  it.each([
    ["ended", result("ended"), "This connection attempt has ended"],
    ["failed", result("failed"), "OpenRouter didn't connect"],
    ["unknown", result("toString"), "OpenRouter didn't connect"],
    [
      "refused by the service",
      () => Promise.resolve(Response.json({}, { status: 409 })),
      "OpenRouter didn't connect",
    ],
    [
      "unreachable",
      () => Promise.reject(new TypeError("offline")),
      "Emotiona couldn't be reached",
    ],
  ])("says what to do when it is %s", async (_name, answer, heading) => {
    await open("?code=the-code&state=s", answer);
    expect(await screen.findByRole("heading", { name: heading })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(/Go back to Studio/u);
  });

  it("says that it is connecting until the service answers", async () => {
    let answer: (response: Response) => void = () => {};
    await open("?code=c&state=s", () => new Promise((done) => (answer = done)));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Connecting OpenRouter" }),
      ).toBeVisible(),
    );
    answer(Response.json({ result: "connected" }));
    expect(
      await screen.findByRole("heading", { name: "OpenRouter is connected" }),
    ).toBeVisible();
  });

  it("keeps the code out of the Referer of everything the page loads", () => {
    const html = readFileSync("connect.html", "utf8");
    const document = new DOMParser().parseFromString(html, "text/html");
    const loads = document.querySelector("link, script, img");
    const referrer = document.querySelector('meta[name="referrer"]');
    // "no-referrer" would also send "Origin: null", which the service refuses.
    expect(referrer?.getAttribute("content")).toBe("strict-origin");
    expect(
      referrer!.compareDocumentPosition(loads!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
