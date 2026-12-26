import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatError } from "../contract";
import type { Route } from "./account";
import { limitPlaceholder } from "./copy";
import { failureWords, nextSteps } from "./failure";
import type { Failure } from "./failure";
import { dollars, estimate, priceLine } from "./price";

const now = Date.parse("2026-12-25T18:00:00Z");
const route: Route = {
  source: "openrouter",
  model: null,
  privateOnly: false,
  connections: 0,
};
const failure = (error: ChatError, more: Partial<Failure> = {}): Failure => ({
  error,
  resetsAt: null,
  route,
  ...more,
});
const steps = (
  of: Failure,
  at: Route = route,
  time = now,
  connecting = false,
) =>
  nextSteps(
    of,
    at,
    [{ source: "openrouter", state: "ready" }],
    connecting,
    time,
  );

afterEach(() => vi.unstubAllEnvs());

describe("a failure of OpenRouter", () => {
  it.each([
    ["not-connected", /isn't connected/u, ["connect"]],
    ["key-rejected", /no longer accepts your key/u, ["connect"]],
    [
      "no-credit",
      /no OpenRouter credit left/u,
      ["free-model", "openrouter-page", "send-again"],
    ],
    ["daily-limit", /daily request limit is reached/u, ["paid-model"]],
    ["no-private-provider", /No private provider/u, ["another-model"]],
    [
      "format-unsupported",
      /can't reply in Studio's format/u,
      ["another-model"],
    ],
    ["model-busy", /The model is busy/u, ["another-model", "send-again"]],
    ["model-gone", /no longer offered/u, ["another-model"]],
    ["no-free-model", /No free model/u, ["paid-model"]],
    ["outage", /isn't answering/u, ["send-again"]],
    ["timed-out", /took too long/u, ["another-model", "send-again"]],
    ["failed", /OpenRouter refused/u, ["send-again"]],
  ] as const)("%s has its own words and next step", (error, title, next) => {
    const words = failureWords(failure(error), now);
    expect(words.title).toMatch(title);
    expect(words.detail).toMatch(/^Nothing changed\./u);
    expect(steps(failure(error))).toEqual(next);
  });

  it("offers no free model when a free one had no credit either", () => {
    const of = failure("no-credit", { route: { ...route, free: true } });
    expect(failureWords(of).detail).not.toContain("free model");
    expect(steps(of)).toEqual(["openrouter-page", "send-again"]);
    expect(failureWords(failure("no-credit")).detail).toContain(
      "use a free model",
    );
  });

  it("doesn't count a list that was read since as a change", () => {
    expect(steps(failure("key-rejected"), { ...route, free: false })).toEqual([
      "connect",
    ]);
  });

  it("offers to send again once the person changed something", () => {
    for (const change of [
      { model: "vendor/paid" },
      { privateOnly: true },
      { connections: 1 },
      { source: "subscription" as const },
    ])
      expect(steps(failure("key-rejected"), { ...route, ...change })).toEqual([
        "send-again",
      ]);
  });

  it("leaves what needs a connection to the panel that asks for one", () => {
    const offered = (error: ChatError, at?: Route) =>
      steps(failure(error), at, now, true);
    for (const error of [
      "key-rejected",
      "daily-limit",
      "no-private-provider",
      "model-busy",
      "outage",
    ] as const)
      expect(offered(error)).toEqual([]);
    expect(offered("daily-limit", { ...route, connections: 1 })).toEqual([]);
    expect(offered("no-credit")).toEqual(["openrouter-page"]);
  });

  it("says whose privacy setting left no provider", () => {
    const on = { route: { ...route, privateOnly: true } };
    expect(failureWords(failure("no-private-provider", on)).detail).toContain(
      "“Private models only” is on and stays on.",
    );
    expect(failureWords(failure("no-private-provider")).detail).toContain(
      "The privacy settings of your OpenRouter account",
    );
  });
});

describe("the daily limit", () => {
  const limit = (resetsAt: string | null, at = now) =>
    failureWords(failure("daily-limit", { resetsAt }), at).detail;

  it.each([
    ["America/Los_Angeles", /4:00 PM PST/u],
    ["Asia/Tokyo", /9:00 AM GMT\+9/u],
  ])("ends in the time zone of the person, %s", (zone, shown) => {
    vi.stubEnv("TZ", zone);
    const detail = limit("2026-12-26T00:00:00Z").replace(/\u202f/gu, " ");
    expect(detail).toMatch(shown);
    expect(detail).toContain("in about 6 hours.");
    expect(
      limitPlaceholder("2026-12-26T00:00:00Z").replace(/\u202f/gu, " "),
    ).toMatch(shown);
  });

  it("has words for a time that is close, past or unknown", () => {
    expect(limit("2026-12-25T18:01:00Z")).toContain("in about 1 minute.");
    expect(limit("2026-12-25T18:40:00Z")).toContain("in about 40 minutes.");
    expect(limit("2026-12-25T19:00:00Z")).toContain("in about 1 hour.");
    expect(limit("2026-12-25T17:00:00Z")).toContain("have reset since");
    for (const unknown of [null, "soon"])
      expect(limit(unknown)).toContain("OpenRouter didn't say when");
    expect(limitPlaceholder(null)).toBe("Free limit reached");
  });

  it("can be sent again after it ended", () => {
    const resetsAt = "2026-12-26T00:00:00Z";
    const ended = Date.parse(resetsAt);
    expect(steps(failure("daily-limit", { resetsAt }), route, ended)).toEqual([
      "paid-model",
      "send-again",
    ]);
  });
});

describe("a failure of the subscription", () => {
  const own = { route: { ...route, source: "subscription" as const } };

  it("offers OpenRouter only to an account that has it", () => {
    const off = failure("off", own);
    expect(failureWords(off)).toEqual({
      title: "Your PC isn't reachable. Turn it on, or connect OpenRouter.",
      detail: "Nothing changed.",
    });
    expect(steps(off, own.route)).toEqual(["use-openrouter", "send-again"]);
    expect(nextSteps(off, own.route, [], false)).toEqual(["send-again"]);
  });
});

describe("prices", () => {
  const model = {
    id: "vendor/paid",
    name: "Paid",
    free: false,
    promptPrice: "0.0000003",
    completionPrice: "0.0000012",
    requestPrice: "0",
  };

  it("estimates a message from its size and a usual reply", () => {
    // 30,000 characters are 10,000 tokens: 0.003, and 1,000 out: 0.0012.
    expect(estimate(model, 30_000)).toBeCloseTo(0.0042);
    expect(estimate({ ...model, requestPrice: "0.01" }, 0)).toBeCloseTo(0.0112);
  });

  it("are short and never round to nothing", () => {
    expect(dollars(0.0042)).toBe("$0.0042");
    expect(dollars(0.00423)).toBe("$0.0042");
    expect(dollars(0.000012)).toBe("less than $0.0001");
    expect(dollars(1.234)).toBe("$1.23");
    expect(dollars(0)).toBe("$0");
    expect(priceLine(model)).toBe("$0.30 in, $1.20 out per million tokens");
    expect(priceLine({ ...model, requestPrice: "0.005" })).toMatch(
      /, and \$0\.005 a message$/u,
    );
  });
});
