import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import examples from "../../../../docs/solar-ridge/service/examples.json";
import { previewTransport as preview, previewSpec } from "./preview-fixtures";
import type { Run, RunSpec, ServiceTransport } from "./service";
import { TargetsSheet } from "./targets-sheet";

const game = { id: "solar-1", name: "Solar Ridge", kind: "example" } as const;
const initialSpec = previewSpec("complete");

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function runFixture(name: string) {
  const fixture = examples.find((value) => value.name === name);
  if (
    !fixture ||
    fixture.response.status !== 200 ||
    !fixture.response.body.plan
  ) {
    throw new Error(`Missing run fixture ${name}`);
  }
  return fixture.response.body;
}

const completeRun = runFixture("complete");
const shortageRun = runFixture("budget-below-pool");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function renderSheet(transport: ServiceTransport = preview) {
  const generated: { spec: RunSpec; run: Run }[] = [];
  const props = {
    game,
    initialSpec,
    transport,
    onGenerated: (spec: RunSpec, run: Run) => generated.push({ spec, run }),
  };
  return { ...render(<TargetsSheet {...props} />), props, generated };
}

async function readyToGenerate() {
  const button = screen.getByRole("button", { name: "Generate" });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

describe("Targets", () => {
  it("provides accessible controls, a session notice, nine buckets and a valid generated result", async () => {
    const user = userEvent.setup();
    const { generated } = renderSheet();
    expect(
      screen.getByRole("heading", { name: "Targets" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Example")).toBeInTheDocument();
    expect(screen.getByText(/reloading or closing/i)).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: "Volatility (σ) profile" }),
    ).toHaveValue("medium");

    const generate = await readyToGenerate();
    expect(screen.getByRole("radio", { name: "Fitted" })).toBeChecked();
    expect(screen.getByText("50%")).toBeVisible();
    const table = screen.getByRole("table", { name: "Planned payout mix" });
    expect(
      within(table)
        .getAllByRole("rowheader")
        .map((header) => header.textContent),
    ).toEqual([
      "0×",
      "<1×",
      "1–2×",
      "2–5×",
      "5–10×",
      "10–20×",
      "20–50×",
      "50–100×",
      "100×+",
    ]);
    expect(within(table).getByRole("row", { name: /<1×/ })).toHaveTextContent(
      "0.5×225",
    );
    await user.click(generate);
    await waitFor(() =>
      expect(generated).toEqual([{ spec: initialSpec, run: completeRun }]),
    );
  });

  it("seeds explicit quotas from the plan, invalidates a mismatched total and restores a matching plan", async () => {
    const user = userEvent.setup();
    const { generated } = renderSheet();
    await readyToGenerate();
    const explicit = screen.getByRole("radio", { name: "Explicit" });
    await user.click(explicit);
    expect(explicit).toBeChecked();
    const zeroQuota = screen.getByRole("spinbutton", {
      name: /^0× quota$/u,
    });
    expect(zeroQuota).toHaveValue(2);
    await screen.findByText("4 of 4 seeds");
    await user.clear(zeroQuota);
    await user.type(zeroQuota, "1");
    expect(screen.getByRole("alert")).toHaveTextContent(/total matches/i);
    expect(zeroQuota).toBeInvalid();
    expect(screen.getByText("3 of 4 seeds")).toBeVisible();
    expect(screen.queryByText("50%")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
    await user.clear(zeroQuota);
    await user.type(zeroQuota, "2");
    await user.click(await readyToGenerate());
    await waitFor(() =>
      expect(generated[0]?.spec.quotas).toEqual({
        mode: "fixed",
        counts: [2, 2, 0, 0, 0, 0, 0, 0, 0],
      }),
    );
  });

  it("allows generation below the pool size and explains the budget limit", async () => {
    const user = userEvent.setup();
    const { generated } = renderSheet();
    await readyToGenerate();
    const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
    await user.clear(budget);
    await user.type(budget, "3");
    expect(
      screen.getByText(/each draw can add at most one retained seed/i),
    ).toBeVisible();
    await user.click(await readyToGenerate());
    await waitFor(() => expect(generated).toHaveLength(1));
    expect(generated[0]?.run).toMatchObject({
      retained: { count: 3 },
      lastFillAt: null,
    });
  });

  it("shows infeasible guidance and hides the plan until the targets recover", async () => {
    const user = userEvent.setup();
    renderSheet();
    await readyToGenerate();
    const rtp = screen.getByRole("spinbutton", { name: "RTP (%)" });
    await user.clear(rtp);
    await user.type(rtp, "0");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /raise rtp or lower the hit target/i,
    );
    expect(screen.queryByText("50%")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
    await user.clear(rtp);
    await user.type(rtp, "25");
    await readyToGenerate();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("retries a network failure for the current plan and an invalid response for generation", async () => {
    const user = userEvent.setup();
    let planAttempts = 0;
    let generationAttempts = 0;
    const transport: ServiceTransport = (path, body, signal) => {
      if (path === "/api/v1/plan" && planAttempts++ === 0) {
        return Promise.reject(new Error("offline"));
      }
      if (path === "/api/v1/runs" && generationAttempts++ === 0) {
        return Promise.resolve(response({ bad: true }));
      }
      return preview(path, body, signal);
    };
    const { generated } = renderSheet(transport);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /connection and retry/i,
    );
    await user.click(screen.getByRole("button", { name: "Retry plan" }));
    await user.click(await readyToGenerate());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /invalid response/i,
    );
    expect(generated).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Retry generation" }));
    await waitFor(() => expect(generated).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows service_busy and retries the same generation only on request", async () => {
    const user = userEvent.setup();
    const submitted: string[] = [];
    const transport: ServiceTransport = (path, body, signal) => {
      if (path === "/api/v1/runs") {
        submitted.push(body);
        if (submitted.length === 1) {
          return Promise.resolve(
            Response.json(
              {
                error: {
                  code: "service_busy",
                  message:
                    "The service is busy with other runs. Retry after a short wait.",
                  path: null,
                },
              },
              { status: 503, headers: { "Retry-After": "1" } },
            ),
          );
        }
      }
      return preview(path, body, signal);
    };
    const { generated } = renderSheet(transport);
    await user.click(await readyToGenerate());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /service is busy with other runs/i,
    );
    expect(
      screen.getByRole("spinbutton", { name: "Candidate budget" }),
    ).toHaveValue(8);
    expect(screen.getByRole("radio", { name: "Fitted" })).toBeChecked();
    expect(generated).toEqual([]);
    expect(submitted).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Retry generation" }));
    await waitFor(() => expect(generated).toHaveLength(1));
    expect(submitted).toEqual([submitted[0], submitted[0]]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["success", "error"] as const)(
    "ignores a delayed plan %s after an edit",
    async (outcome) => {
      const user = userEvent.setup();
      const first = deferred<Response>();
      let firstSignal: AbortSignal | undefined;
      const transport: ServiceTransport = (path, body, signal) => {
        if (path === "/api/v1/plan" && body.includes('"budget":8')) {
          firstSignal = signal;
          return first.promise;
        }
        return preview(path, body, signal);
      };
      renderSheet(transport);
      const budget = screen.getByRole("spinbutton", {
        name: "Candidate budget",
      });
      await user.clear(budget);
      await user.type(budget, "3");
      await readyToGenerate();
      expect(firstSignal?.aborted).toBe(true);
      await act(async () => {
        if (outcome === "success") first.resolve(response(completeRun.plan));
        else first.reject(new Error("delayed connection failure"));
        await first.promise.catch(() => undefined);
      });
      expect(screen.getByText("133.333%")).toBeVisible();
      expect(screen.queryByText("50%")).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it.each(["same-name game switch", "edit", "unmount"] as const)(
    "ignores delayed generation success after a %s",
    async (action) => {
      const user = userEvent.setup();
      const request = deferred<Response>();
      let runSignal: AbortSignal | undefined;
      const transport: ServiceTransport = (path, body, signal) => {
        if (path === "/api/v1/runs") {
          runSignal = signal;
          return request.promise;
        }
        return preview(path, body, signal);
      };
      const { rerender, unmount, generated, props } = renderSheet(transport);
      await user.click(await readyToGenerate());
      expect(
        screen.getByRole("button", { name: "Generating…" }),
      ).toBeDisabled();
      if (action === "same-name game switch") {
        rerender(
          <TargetsSheet
            {...props}
            game={{ ...game, id: "solar-2" }}
            initialSpec={previewSpec("budget-below-pool")}
          />,
        );
        expect(
          screen.getByRole("spinbutton", { name: "Candidate budget" }),
        ).toHaveValue(3);
      } else if (action === "edit") {
        const seed = screen.getByRole("spinbutton", { name: "Starting seed" });
        await user.clear(seed);
        expect(screen.getByRole("alert")).toHaveTextContent(/starting seed/i);
      } else {
        unmount();
      }
      expect(runSignal?.aborted).toBe(true);
      await act(async () => {
        request.resolve(response(completeRun));
        await request.promise;
      });
      expect(generated).toEqual([]);
      if (action === "same-name game switch") {
        await readyToGenerate();
        expect(screen.getByText("133.333%")).toBeVisible();
      }
    },
  );

  it("ignores a delayed run failure after a successful run for the edited settings", async () => {
    const user = userEvent.setup();
    const first = deferred<Response>();
    const transport: ServiceTransport = (path, body, signal) => {
      if (path === "/api/v1/runs" && body.includes('"budget":8'))
        return first.promise;
      if (path === "/api/v1/runs")
        return Promise.resolve(response(shortageRun));
      return preview(path, body, signal);
    };
    const { generated } = renderSheet(transport);
    await user.click(await readyToGenerate());
    const budget = screen.getByRole("spinbutton", { name: "Candidate budget" });
    await user.clear(budget);
    await user.type(budget, "3");
    await user.click(await readyToGenerate());
    await waitFor(() => expect(generated).toHaveLength(1));
    await act(async () => {
      first.reject(new Error("delayed failure"));
      await first.promise.catch(() => undefined);
    });
    expect(generated[0]?.spec.budget).toBe(3);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("rejects a valid-shaped fixed run when its fitted volatility differs from the displayed plan", async () => {
    const user = userEvent.setup();
    const transport: ServiceTransport = (path, body, signal) =>
      path === "/api/v1/runs"
        ? Promise.resolve(
            response({
              ...completeRun,
              plan: { ...completeRun.plan, targetSigma: 0.26 },
            }),
          )
        : preview(path, body, signal);
    const { generated } = renderSheet(transport);
    await readyToGenerate();
    await user.click(screen.getByRole("radio", { name: "Explicit" }));
    await user.click(await readyToGenerate());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /invalid response/i,
    );
    expect(generated).toEqual([]);
  });
});
