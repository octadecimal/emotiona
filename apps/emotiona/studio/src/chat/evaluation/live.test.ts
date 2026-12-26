// The live run's rules, against recorded replies: its pace, its limits, when it
// stops and what its report holds. No model is asked.

import { describe, expect, it } from "vitest";
import { LiveError, runLive } from "./live";
import type { LiveOptions } from "./live";
import { cases } from "./run";
import type { EvaluationCase } from "./run";

const exact = cases.find(({ name }) => name === "exact award");
if (!exact) throw new Error("No exact case.");

const many = (count: number): EvaluationCase[] =>
  Array.from({ length: count }, (_, index) => ({
    ...exact,
    name: `${exact.name} ${index}`,
  }));

const right = JSON.stringify(exact.reply);

const reply = (text: string, more: object = {}) => ({
  version: 1,
  status: "reply",
  source: "openrouter",
  reply: text,
  model: "maker/model:free",
  cost: "0",
  ...more,
});

const refusal = (error: string) => ({
  version: 1,
  status: "error",
  error,
  resetsAt: null,
});

const free = {
  id: "maker/model:free",
  free: true,
  promptPrice: "0",
  completionPrice: "0",
  requestPrice: "0",
};
const paid = {
  id: "maker/paid",
  free: false,
  promptPrice: "0.000001",
  completionPrice: "0.000002",
  requestPrice: "0",
};

interface Stand {
  /** The answer to each message in turn, the last one for good. */
  readonly answers?: unknown[];
  readonly chosen?: string | null;
  readonly sources?: unknown[];
}

/** A service on a clock that only waiting moves. */
function stand({
  answers = [reply(right)],
  chosen = null,
  sources = [{ source: "openrouter", state: "ready" }],
}: Stand = {}) {
  const clock = { time: Date.UTC(2026, 11, 26, 8, 30) };
  const sent: { at: number; body: Record<string, unknown> }[] = [];
  const transport: typeof fetch = (path, init) => {
    const json = (body: unknown) => Promise.resolve(Response.json(body));
    if (path === "/api/studio/chat" && typeof init?.body === "string") {
      sent.push({
        at: clock.time,
        body: JSON.parse(init.body) as Record<string, unknown>,
      });
      return json(answers[Math.min(sent.length, answers.length) - 1]);
    }
    if (path === "/api/studio/chat")
      return json({ version: 1, offered: true, sources });
    if (path === "/api/studio/chat/openrouter/settings")
      return json({ model: chosen, privateOnly: false });
    if (path === "/api/studio/chat/openrouter/models")
      return json({
        defaultModel: free.id,
        addedCharacters: 1000,
        models: [free, paid],
      });
    return json({ exactPayoutEvidence: [] });
  };
  const options = (more: Partial<LiveOptions> = {}): LiveOptions => ({
    transport,
    source: "openrouter",
    instructions: "abc123",
    now: () => clock.time,
    wait: (milliseconds) => {
      clock.time += milliseconds;
      return Promise.resolve();
    },
    cases: many(3),
    ...more,
  });
  return { sent, options };
}

describe("a live run", () => {
  it("names the source and sends at most six requests a minute", async () => {
    const { sent, options } = stand();

    const run = await runLive(options({ cases: many(8) }));

    expect(run.pass).toBe(true);
    expect(sent.map(({ body }) => body.source)).toEqual(
      Array(8).fill("openrouter"),
    );
    expect(sent.slice(1).map(({ at }, index) => at - sent[index]!.at)).toEqual(
      Array(7).fill(10_000),
    );
  });

  it("stops at fifty requests, retries included", async () => {
    const { sent, options } = stand({ answers: [reply("Sure!")] });

    const run = await runLive(options({ cases: many(27) }));

    expect(sent).toHaveLength(50);
    expect(run.pass).toBe(false);
    expect(run.report).toContain("Stopped early: 50 requests were sent.");
    expect(run.report).toContain("Cases run: 25 of 27");
  });

  it.each([
    "daily-limit",
    "no-credit",
    "key-rejected",
    "out-of-quota",
    "off",
    "too-old",
    "untested-version",
    "no-private-provider",
    "format-unsupported",
    "model-gone",
    "no-free-model",
  ])("stops at once on %s", async (error) => {
    const { sent, options } = stand({
      answers: [reply(right), refusal(error)],
    });

    const run = await runLive(options());

    expect(sent).toHaveLength(2);
    expect(run.pass).toBe(false);
    expect(run.report).toContain(`Stopped early: ${error}.`);
    expect(run.report).toContain("Cases run: 1 of 3");
  });

  it.each(["off", "out-of-quota", "too-old", "untested-version"])(
    "sends nothing to a source that is %s",
    async (state) => {
      const { sent, options } = stand({
        sources: [{ source: "subscription", state }],
      });

      await expect(
        runLive(options({ source: "subscription" })),
      ).rejects.toThrow(state);
      expect(sent).toHaveLength(0);
    },
  );

  it("asks a busy model again, once, after the other cases", async () => {
    const { sent, options } = stand({
      answers: [refusal("model-busy"), reply(right)],
    });

    const run = await runLive(options());

    expect(sent).toHaveLength(4);
    expect(run.pass).toBe(true);
    expect(run.report).toContain("As expected: 3 of 3, needs 3");
    expect(run.report).toContain("Requests sent: 4, retries included");
  });

  it("reports a case without an answer apart, and can't pass", async () => {
    const { sent, options } = stand({
      answers: [...Array<unknown>(9).fill(reply(right)), refusal("model-busy")],
    });

    const run = await runLive(options({ cases: many(10) }));

    expect(sent).toHaveLength(11);
    expect(run.pass).toBe(false);
    expect(run.report).toContain("As expected: 9 of 10, needs 9");
    expect(run.report).toContain("Differs: 0");
    expect(run.report).toContain("No answer: 1");
    expect(run.report).toContain("| no answer |");
  });

  it("keeps within fifty requests when it asks again", async () => {
    const { sent, options } = stand({ answers: [refusal("model-busy")] });

    await runLive(options({ cases: many(27) }));

    expect(sent).toHaveLength(50);
  });

  it("shows each reply of a case that differs, and why it was refused", async () => {
    const { options } = stand({
      answers: [
        reply("Sure ``` here"),
        reply(
          JSON.stringify({
            reply: {
              kind: "goals",
              say: [],
              goals: [{ goal: "rtp", rtp: "50" }],
            },
          }),
        ),
        reply(right),
        refusal("outage"),
      ],
    });

    const { report } = await runLive(options());

    expect(report).toContain("## Replies of the cases that differ");
    expect(report).toContain("Attempt 1: refused, not-json:");
    expect(report).toContain("````\nSure ``` here\n````");
    expect(report).toContain(
      "Attempt 2: accepted. Studio: Target RTP must be between 92% and 98%.",
    );
    expect(report).toContain('"rtp": "50"');
    expect(report).toContain("Attempt 1: no reply, outage.");
    // A case as expected is not repeated.
    expect(report).not.toContain("### exact award 1");
  });

  it("asks a paid model only with a price limit", async () => {
    const { sent, options } = stand({ chosen: paid.id });

    await expect(runLive(options())).rejects.toThrow(LiveError);
    expect(sent).toHaveLength(0);
  });

  it("stops before a request could pass the price limit", async () => {
    // One reply may cost 16,384 tokens out, some 0.033 dollars, and more in.
    const { sent, options } = stand({
      chosen: paid.id,
      answers: [reply(right, { model: paid.id, cost: "0.03" })],
    });

    const run = await runLive(options({ maxCost: 0.1, cases: many(9) }));

    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length * 0.03).toBeLessThanOrEqual(0.1);
    expect(run.report).toContain(
      "Stopped early: the next request could pass the price limit of 0.1 USD.",
    );
    expect(run.report).toContain(
      `Cost OpenRouter reported: ${(sent.length * 0.03).toFixed(2)} USD`,
    );
  });

  it("counts a reply with no cost as the most it could have cost", async () => {
    const { sent, options } = stand({
      chosen: paid.id,
      answers: [reply(right, { model: paid.id, cost: null })],
    });

    await runLive(options({ maxCost: 0.1, cases: many(9) }));

    expect(sent).toHaveLength(2);
  });

  it("refuses a source the account doesn't have", async () => {
    const { sent, options } = stand();

    await expect(runLive(options({ source: "subscription" }))).rejects.toThrow(
      "no subscription source",
    );
    expect(sent).toHaveLength(0);
  });

  it("reports the date, source, model, instructions, cases, cost and verdict", async () => {
    const { options } = stand({
      answers: [
        reply(right),
        reply(
          JSON.stringify({
            reply: {
              kind: "cant",
              say: [{ kind: "words", words: "See [this](x) | now" }],
              reason: "unsupported",
            },
          }),
        ),
      ],
    });

    const { report, fileName, pass } = await runLive(options());

    expect(pass).toBe(false);
    expect(fileName).toBe("evaluation-2026-12-26-0830-openrouter.md");
    for (const line of [
      "- Date: 2026-12-26 08:30 UTC",
      "- Source: openrouter",
      "- Model: maker/model:free",
      "- Instructions: contract version 1, abc123",
      "- Requests sent: 3, retries included",
      "- Cost OpenRouter reported: 0.00 USD",
      "- Verdict: fail",
    ])
      expect(report).toContain(line);
    expect(report).toContain("make 5 cherries pay 10x");
    expect(report).toContain("5 × Cherry → 10×");
    // The model's words stay inside code, where they can't make a link.
    expect(report).toContain(
      '`{"outcome":"nothing","says":"See [this](x) / now","kind":"cant"}`',
    );
  });

  it("leaves out the cases kept for CI", async () => {
    const { sent, options } = stand();

    await runLive(options({ cases: [{ ...exact, ciOnly: true }, exact] }));

    expect(sent).toHaveLength(1);
  });
});
