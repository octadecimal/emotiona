import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import { generateActionState, GenerateHeader } from "./actions";

const noop = () => undefined;

function headerActions({
  phone = false,
  stale = false,
  payoutOnly = false,
  analyze = true,
  searchAgain = true,
  paused = false,
}) {
  const draft = {} as StudioDraft<LinesDraft>;
  render(
    <GenerateHeader
      draft={draft}
      active
      phone={phone}
      stale={stale}
      payoutOnly={payoutOnly}
      preset="Standard"
      command={{
        statusText: "Search complete",
        beaconState: "done",
        cursor: null,
        onOpenBudget: noop,
        ...(paused ? { onResumeJob: noop } : {}),
        ...(analyze ? { onAnalyze: noop } : {}),
        ...(searchAgain ? { onSearchAgain: noop } : {}),
      }}
    />,
  );
  const actions = generateActionState(draft).get()?.actions;
  return [
    actions?.primary.label,
    ...(actions?.secondary?.map((action) => action?.label) ?? []),
  ];
}

describe("Generate header actions", () => {
  it("keeps Analyze first while the result is current", () => {
    expect(headerActions({})).toEqual([
      "Analyze result",
      "Search again",
      "Budget",
    ]);
  });

  it("offers Search again first once the result is earlier", () => {
    expect(headerActions({ stale: true })).toEqual([
      "Search again",
      "Analyze result",
      "Budget",
    ]);
    expect(headerActions({ stale: true, analyze: false })).toEqual([
      "Search again",
      "Budget",
    ]);
    expect(headerActions({ stale: true, phone: true })).toEqual([
      "Search again",
    ]);
  });

  it("reviews a payout-only launch first with complete-round targets", () => {
    const props = { stale: true, payoutOnly: true, searchAgain: false };
    expect(headerActions(props)).toEqual([
      "Review payout-only launch",
      "Analyze result",
    ]);
    expect(headerActions({ ...props, phone: true })).toEqual([
      "Review payout-only launch",
    ]);
  });

  it("leaves a paused search's controls alone", () => {
    expect(headerActions({ stale: true, paused: true })).toEqual([
      "Analyze result",
      "Budget",
      "Resume",
    ]);
  });
});
