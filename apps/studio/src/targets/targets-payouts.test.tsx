import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import study from "../../../../docs/solar-ridge/service/study.json";
import { previewSpec, previewTransport } from "./preview-fixtures";
import { parseRunSpec, serializeRunSpec } from "./service";
import type { ServiceTransport } from "./service";
import { TargetsSheet } from "./targets-sheet";

const game = { id: "test", name: "Test game", kind: "personal" } as const;
const initialSpec = previewSpec("complete");

it("applies payout edits to Targets and discards them back to the original spec", async () => {
  const user = userEvent.setup();
  render(
    <TargetsSheet
      game={game}
      initialSpec={initialSpec}
      transport={previewTransport}
      onGenerated={() => undefined}
    />,
  );
  const generate = screen.getByRole("button", { name: "Generate" });
  await waitFor(() => expect(generate).toBeEnabled());
  const configure = screen.getByRole("button", { name: "Configure payouts" });
  await user.click(configure);
  expect(
    screen.getByRole("dialog", { name: "Configure payouts" }),
  ).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "100×+ draw odds" }), {
    target: { value: "0.031" },
  });
  await user.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(configure).toHaveFocus());
  expect(screen.getByText(/100×\+ odds.*0\.031/u)).toBeVisible();
  expect(screen.getByText(/0× odds.*auto-balanced/u)).toBeVisible();
  expect(generate).toBeDisabled();
  await user.click(screen.getByRole("button", { name: /discard/i }));
  await waitFor(() => expect(generate).toBeEnabled());
  expect(screen.queryByText(/100×\+ odds.*0\.031/u)).toBeNull();
});

function deferredPlan(body: string, signal: AbortSignal) {
  let finish!: (result: Response) => void;
  let fail!: (reason: Error) => void;
  const promise = new Promise<Response>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { body, signal, promise, finish, fail };
}

const original = serializeRunSpec(initialSpec);

function transportWithDelayedPlans() {
  const plans: ReturnType<typeof deferredPlan>[] = [];
  const generated: string[] = [];
  const transport: ServiceTransport = (path, body, signal) => {
    if (path === "/api/v1/runs") {
      generated.push(body);
      return previewTransport(path, body, signal);
    }
    if (plans.length === 0 && body === original) {
      const first = deferredPlan(body, signal);
      plans.push(first);
      void previewTransport(path, body, signal).then(first.finish, first.fail);
      return first.promise;
    }
    const plan = deferredPlan(body, signal);
    plans.push(plan);
    return plan.promise;
  };
  return { plans, generated, transport };
}

function rareOdds() {
  return screen.getByRole("textbox", { name: "100×+ draw odds" });
}

it("requires the newest request across A → B → A and retries it manually", async () => {
  const user = userEvent.setup();
  const { plans, generated, transport } = transportWithDelayedPlans();
  const { container } = render(
    <TargetsSheet
      game={game}
      initialSpec={initialSpec}
      transport={transport}
      onGenerated={() => undefined}
    />,
  );
  const generate = screen.getByRole("button", { name: "Generate" });
  await waitFor(() => expect(generate).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Configure payouts" }));
  const auto = screen.getByRole("button", { name: "Auto-balance 0×" });
  await user.click(auto);
  await user.click(auto);
  expect(plans).toHaveLength(1);

  fireEvent.change(rareOdds(), { target: { value: "0.031" } });
  const edited = plans.at(1);
  expect(edited?.body).not.toEqual(original);
  fireEvent.change(rareOdds(), { target: { value: "0" } });
  const restored = plans.at(2);
  expect(restored?.body).toEqual(original);
  expect(edited?.signal.aborted).toBe(true);
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(screen.getByText("Updating plan…")).toBeVisible();
  expect(generate).toBeDisabled();
  fireEvent.submit(container.querySelector("form")!);
  expect(generated).toEqual([]);

  await act(async () => {
    edited?.finish(
      await previewTransport(
        "/api/v1/plan",
        original,
        new AbortController().signal,
      ),
    );
  });
  expect(generate).toBeDisabled();
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => {
    restored?.fail(new Error("offline"));
    await restored?.promise.catch(() => undefined);
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /connection and retry/i,
  );
  await user.click(screen.getByRole("button", { name: "Retry plan" }));
  const retried = plans.at(3);
  expect(retried?.body).toEqual(original);
  expect(generate).toBeDisabled();
  await act(async () => {
    retried?.finish(
      await previewTransport(
        "/api/v1/plan",
        original,
        new AbortController().signal,
      ),
    );
  });
  await user.click(generate);
  expect(generated).toEqual([original]);
});

it.each(["cancel", "switch game", "change client", "unmount"] as const)(
  "aborts the live editor plan on %s and ignores a late transport failure",
  async (action) => {
    const user = userEvent.setup();
    const { plans, transport } = transportWithDelayedPlans();
    const props = {
      game,
      initialSpec,
      transport,
      onGenerated: () => undefined,
    };
    const { rerender, unmount } = render(<TargetsSheet {...props} />);
    await user.click(screen.getByRole("button", { name: "Configure payouts" }));
    fireEvent.change(rareOdds(), { target: { value: "0.031" } });
    const edited = plans.at(1);
    expect(edited?.signal.aborted).toBe(false);
    if (action === "cancel") {
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(plans.at(2)?.body).toBe(original);
    } else if (action === "switch game") {
      rerender(
        <TargetsSheet
          {...props}
          game={{ ...game, id: "replacement" }}
          transport={previewTransport}
        />,
      );
    } else if (action === "change client") {
      rerender(<TargetsSheet {...props} transport={previewTransport} />);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /no recorded plan/i,
      );
    } else {
      unmount();
    }
    expect(edited?.signal.aborted).toBe(true);
    await act(async () => {
      edited?.fail(new Error("late response after cancellation"));
      await edited?.promise.catch(() => undefined);
    });
    expect(screen.queryByText(/connection and retry/i)).toBeNull();
  },
);

it("discards an applied configuration to the selected run's submitted spec during validation", async () => {
  const user = userEvent.setup();
  const { plans, transport } = transportWithDelayedPlans();
  render(
    <TargetsSheet
      game={game}
      initialSpec={initialSpec}
      submittedSpec={previewSpec("budget-below-pool")}
      transport={transport}
      onGenerated={() => undefined}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Configure payouts" }));
  fireEvent.change(rareOdds(), { target: { value: "0.031" } });
  const edited = plans.at(1);
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(edited?.signal.aborted).toBe(false);
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(edited?.signal.aborted).toBe(true);
  expect(
    screen.getByRole("spinbutton", { name: "Candidate budget" }),
  ).toHaveValue(3);
  expect(plans.at(2)?.body).toBe(
    serializeRunSpec(previewSpec("budget-below-pool")),
  );
  await act(async () => {
    edited?.fail(new Error("late response after discard"));
    await edited?.promise.catch(() => undefined);
  });
  expect(screen.queryByRole("alert")).toBeNull();
});

function startDrag() {
  fireEvent.keyDown(rareOdds(), { key: "ArrowDown", altKey: true });
  const slider = screen.getByRole("slider", { name: "100×+ draw odds" });
  fireEvent.pointerDown(slider, { pointerId: 1, button: 0 });
  return slider;
}

it("updates during a drag, flushes the final spec on release and keeps Generate guarded", async () => {
  const user = userEvent.setup();
  const { plans, generated, transport } = transportWithDelayedPlans();
  const { container } = render(
    <TargetsSheet
      game={game}
      initialSpec={initialSpec}
      transport={transport}
      onGenerated={() => undefined}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Configure payouts" }));
  const slider = startDrag();
  vi.useFakeTimers();
  try {
    fireEvent.change(slider, { target: { value: "1000" } });
    expect(rareOdds()).toHaveValue("0.001");
    fireEvent.change(slider, { target: { value: "2000" } });
    expect(rareOdds()).toHaveValue("0.002");
    expect(plans).toHaveLength(1);

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(plans).toHaveLength(2);
    const provisional = plans.at(1);
    fireEvent.change(slider, { target: { value: "3000" } });
    expect(rareOdds()).toHaveValue("0.003");
    expect(provisional?.signal.aborted).toBe(true);
    expect(plans).toHaveLength(2);

    fireEvent.pointerUp(window, { pointerId: 1, button: 0 });
    expect(plans).toHaveLength(3);
    const finalThresholds = [
      0.49997, 0.99997, 0.99997, 0.99997, 0.99997, 0.99997, 0.99997, 0.99997, 1,
    ];
    expect(plans.at(2)?.body).toBe(
      serializeRunSpec({ ...initialSpec, thresholds: finalThresholds }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(
      screen.getByRole("button", { name: "Generate", hidden: true }),
    ).toBeDisabled();
    fireEvent.submit(container.querySelector("form")!);
    expect(generated).toEqual([]);
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(plans).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it.each(["switch game", "unmount", "restore"] as const)(
  "cancels scheduled slider planning on %s",
  async (action) => {
    const user = userEvent.setup();
    const { plans, transport } = transportWithDelayedPlans();
    const props = {
      game,
      initialSpec,
      transport,
      onGenerated: () => undefined,
    };
    const { rerender, unmount } = render(<TargetsSheet {...props} />);
    await user.click(screen.getByRole("button", { name: "Configure payouts" }));
    const slider = startDrag();
    vi.useFakeTimers();
    try {
      fireEvent.change(slider, { target: { value: "1000" } });
      expect(rareOdds()).toHaveValue("0.001");
      expect(plans).toHaveLength(1);
      if (action === "switch game") {
        rerender(
          <TargetsSheet
            {...props}
            game={{ ...game, id: "different" }}
            transport={previewTransport}
          />,
        );
      } else if (action === "unmount") {
        unmount();
      } else {
        fireEvent.click(
          screen.getByRole("button", { name: "Undo slider changes" }),
        );
        expect(rareOdds()).toHaveValue("0.000");
        fireEvent.pointerUp(window, { pointerId: 1, button: 0 });
        expect(rareOdds()).toHaveValue("0.000");
        // Undo may validate the recovered spec immediately but the pending slider
        // work must never send an edited request after restoration.
      }
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      expect(plans.every(({ body }) => body === original)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("keeps the high-precision variant thresholds and explicit counts through Apply and Discard", async () => {
  const user = userEvent.setup();
  const variant = study.find(({ name }) => name === "variant-g32");
  if (!variant) throw new Error("Missing the high-precision study fixture.");
  const spec = parseRunSpec(variant.request.body);
  const requests: string[] = [];
  const transport: ServiceTransport = (_path, body) => {
    requests.push(body);
    return new Promise<Response>(() => {});
  };
  render(
    <TargetsSheet
      game={game}
      initialSpec={spec}
      transport={transport}
      onGenerated={() => undefined}
    />,
  );
  const configure = screen.getByRole("button", { name: "Configure payouts" });
  await user.click(configure);
  expect(rareOdds()).toHaveValue("0.07792477435388");
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(requests).toEqual([JSON.stringify(variant.request.body)]);
  await user.click(configure);
  fireEvent.change(rareOdds(), { target: { value: "0.080012" } });
  await user.click(screen.getByRole("button", { name: "Apply" }));
  expect(requests).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(requests).toHaveLength(3);
  expect(requests.at(-1)).toEqual(JSON.stringify(variant.request.body));
  expect(screen.getByRole("radio", { name: "Explicit" })).toBeChecked();
  expect(screen.getByRole("spinbutton", { name: "100×+ quota" })).toHaveValue(
    59,
  );
});
it("rejects the first A response when the final A request has the same serialized spec", async () => {
  const user = userEvent.setup();
  const requests: ReturnType<typeof deferredPlan>[] = [];
  const transport: ServiceTransport = (_path, body, signal) => {
    const request = deferredPlan(body, signal);
    requests.push(request);
    return request.promise;
  };
  render(
    <TargetsSheet
      game={game}
      initialSpec={initialSpec}
      transport={transport}
      onGenerated={() => undefined}
    />,
  );
  const generate = screen.getByRole("button", { name: "Generate" });
  await user.click(screen.getByRole("button", { name: "Configure payouts" }));
  fireEvent.change(rareOdds(), { target: { value: "0.031" } });
  fireEvent.change(rareOdds(), { target: { value: "0" } });
  const [first, middle, last] = requests;
  expect(first?.body).toBe(original);
  expect(middle?.body).not.toBe(original);
  expect(last?.body).toBe(original);
  expect(first?.signal.aborted).toBe(true);
  expect(middle?.signal.aborted).toBe(true);
  await user.click(screen.getByRole("button", { name: "Apply" }));

  function originalPlan() {
    return previewTransport(
      "/api/v1/plan",
      original,
      new AbortController().signal,
    );
  }
  await act(async () => {
    first?.finish(await originalPlan());
  });
  expect(generate).toBeDisabled();
  await act(async () => {
    last?.finish(await originalPlan());
  });
  expect(generate).toBeEnabled();
});
