import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinesDraft } from "../model/lines-draft";
import { currentRunDraft, type RunDraftIdentity } from "./draft-identity";
import { useRunMatch } from "./draft-notice";

vi.mock("./draft-identity", () => ({ currentRunDraft: vi.fn() }));

const frozen: RunDraftIdentity = { mathHash: "a", payoutPlan: "plan" };
const draftValue = () => ({}) as LinesDraft;

type Props = {
  value: LinesDraft;
  frozen: RunDraftIdentity | null | undefined;
};

function match(initialProps: Props) {
  let renders = 0;
  const hook = renderHook(
    (props: Props) => {
      renders += 1;
      return useRunMatch(props.value, props.frozen);
    },
    { initialProps },
  );
  return { ...hook, renders: () => renders };
}

describe("useRunMatch", () => {
  beforeEach(() => {
    vi.mocked(currentRunDraft).mockReset().mockResolvedValue(frozen);
  });

  it("checks until the run is read, then says unconfirmed if it cannot be", () => {
    const value = draftValue();
    const { result, rerender } = match({ value, frozen: undefined });
    expect(result.current).toBe("checking");
    rerender({ value, frozen: null });
    expect(result.current).toBe("unconfirmed");
  });

  it("separates a changed run from an unknown payout plan", async () => {
    const value = draftValue();
    const { result, rerender } = match({ value, frozen });
    await waitFor(() => expect(result.current).toBe("matches"));
    rerender({ value, frozen: { ...frozen, payoutPlan: "other" } });
    expect(result.current).toBe("changed");
    rerender({ value, frozen: { ...frozen, payoutPlan: null } });
    expect(result.current).toBe("unconfirmed");
  });

  it("does not render again when an edit leaves the identity unchanged", async () => {
    const { result, rerender, renders } = match({
      value: draftValue(),
      frozen,
    });
    await waitFor(() => expect(result.current).toBe("matches"));
    const before = renders();
    vi.mocked(currentRunDraft).mockResolvedValue({ ...frozen });
    rerender({ value: draftValue(), frozen });
    await act(async () => {});
    expect(renders()).toBe(before + 1);
  });

  it("forgets the old draft once no run is compared", async () => {
    const { result, rerender } = match({ value: draftValue(), frozen });
    await waitFor(() => expect(result.current).toBe("matches"));
    rerender({ value: draftValue(), frozen: undefined });
    vi.mocked(currentRunDraft).mockReturnValue(new Promise(() => {}));
    rerender({ value: draftValue(), frozen });
    expect(result.current).toBe("checking");
  });
});
