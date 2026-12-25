import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioHost } from "./host";
import { studioRegistry } from "./production";
import { phoneMediaQuery } from "../stage-kit/sticky-chrome";

function createMediaController(initialPhone: boolean) {
  let isPhone = initialPhone;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query === phoneMediaQuery ? isPhone : false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: (
          _type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          if (query === phoneMediaQuery && typeof listener === "function") {
            listeners.add(listener);
          }
        },
        removeEventListener: (
          _type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          if (query === phoneMediaQuery && typeof listener === "function") {
            listeners.delete(listener);
          }
        },
        dispatchEvent: () => true,
      }) as MediaQueryList,
  );
  return {
    setPhone(next: boolean) {
      isPhone = next;
      const event = {
        matches: next,
        media: phoneMediaQuery,
      } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function openOrchardLines(viewer: string) {
  const user = userEvent.setup();
  render(<StudioHost registry={studioRegistry} viewer={viewer} />);
  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  return user;
}

describe("Slice 30: pending edit recovery across stages and widths", () => {
  it("applies, discards, and rejects a Paytable award edit from Targets and its own header", async () => {
    const user = await openOrchardLines("pending-paytable-award");
    await user.click(screen.getByRole("button", { name: "Paytable" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    await user.click(inspector.getByRole("switch", { name: "Lock" }));
    const awardInput = inspector.getByLabelText("Award ×");
    await user.clear(awardInput);
    await user.type(awardInput, "7");

    // Own stage header shows the pending recovery group.
    const headerGroup = screen.getByRole("group", {
      name: "Pending paytable award actions",
    });
    expect(
      within(headerGroup).getByRole("button", { name: "Apply & lock" }),
    ).toBeVisible();
    expect(
      within(headerGroup).getByRole("button", { name: "Discard" }),
    ).toBeVisible();

    // Switch to Targets: notice shows named edit + Apply & lock + Discard.
    await user.click(screen.getByRole("button", { name: "Targets" }));
    const noticeGroup = screen.getByRole("group", {
      name: "Pending paytable award actions",
    });
    expect(screen.getByText(/paytable award/i)).toBeVisible();
    await user.click(
      within(noticeGroup).getByRole("button", { name: "Apply & lock" }),
    );

    // Stays on Targets, clears notice, and records one undo step.
    expect(
      screen.getByRole("heading", { name: "Payout mix", level: 1 }),
    ).toBeVisible();
    expect(
      screen.queryByRole("group", { name: "Pending paytable award actions" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();

    // Reject an invalid Paytable award from Targets: returns to Game -> Paytable -> focuses Award × with error.
    await user.click(screen.getByRole("button", { name: "Game" }));
    const awardInput2 = inspector.getByLabelText("Award ×");
    await user.clear(awardInput2);
    await user.type(awardInput2, "0");
    await user.click(screen.getByRole("button", { name: "Targets" }));
    const noticeGroup2 = screen.getByRole("group", {
      name: "Pending paytable award actions",
    });
    await user.click(
      within(noticeGroup2).getByRole("button", { name: "Apply & lock" }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Paytable", level: 1 }),
      ).toBeVisible();
    });
    await waitFor(() => {
      expect(inspector.getByLabelText("Award ×")).toHaveFocus();
    });
    expect(inspector.getByRole("alert")).toBeVisible();

    // Discard restores without adding an undo step.
    const headerGroup2 = screen.getByRole("group", {
      name: "Pending paytable award actions",
    });
    await user.click(
      within(headerGroup2).getByRole("button", { name: "Discard" }),
    );
    expect(inspector.getByLabelText("Award ×")).toHaveValue("7");
  });

  it("opens a closed Paytable settings disclosure when Default increment Apply is rejected from Targets", async () => {
    const user = await openOrchardLines("pending-default-increment");
    await user.click(screen.getByRole("button", { name: "Paytable" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    const summary = inspector.getByText("Paytable settings");
    await user.click(summary);
    const input = inspector.getByRole("textbox", {
      name: "Default increment (×)",
    });
    await user.clear(input);
    await user.type(input, "0");
    // Close the disclosure before leaving the stage.
    await user.click(summary);

    await user.click(screen.getByRole("button", { name: "Targets" }));
    const noticeGroup = screen.getByRole("group", {
      name: "Pending default pay increment actions",
    });
    await user.click(
      within(noticeGroup).getByRole("button", { name: "Set increment" }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Paytable", level: 1 }),
      ).toBeVisible();
    });
    await waitFor(() => {
      expect(
        inspector.getByRole("textbox", { name: "Default increment (×)" }),
      ).toHaveFocus();
    });
    expect(inspector.getByRole("alert")).toBeVisible();
  });

  it("applies and rejects Symbol settings from Targets, reopening Symbol settings on error", async () => {
    const user = await openOrchardLines("pending-symbol-settings");
    await user.click(screen.getByRole("button", { name: "Symbols" }));
    await user.click(screen.getByRole("button", { name: "Diamond" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    const summary = inspector.getByText("Symbol settings");
    await user.click(summary);
    const nameInput = inspector.getByRole("textbox", { name: "Name" });
    await user.clear(nameInput);
    // Close disclosure and switch to Targets.
    await user.click(summary);
    await user.click(screen.getByRole("button", { name: "Targets" }));

    const noticeGroup = screen.getByRole("group", {
      name: "Pending symbol settings actions",
    });
    await user.click(
      within(noticeGroup).getByRole("button", { name: "Apply changes" }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Symbols", level: 1 }),
      ).toBeVisible();
    });
    await waitFor(() => {
      expect(inspector.getByRole("textbox", { name: "Name" })).toHaveFocus();
    });
    expect(inspector.getByRole("alert")).toBeVisible();
  });

  it("discards an invalid Targets mix value from Game without an undo step", async () => {
    const user = await openOrchardLines("pending-targets-mix");
    await user.click(screen.getByRole("button", { name: "Targets" }));
    await user.click(screen.getByRole("button", { name: /2×/ }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    const chance = inspector.getByLabelText("Chance (% of paid rounds)");
    await user.clear(chance);
    await user.type(chance, "abc");

    // Own stage header shows Discard only (no Apply).
    const headerGroup = screen.getByRole("group", {
      name: "Pending target mix actions",
    });
    expect(within(headerGroup).getAllByRole("button")).toHaveLength(1);
    expect(
      within(headerGroup).getByRole("button", { name: "Discard" }),
    ).toBeVisible();

    // Switch to Game: notice shows Discard only.
    await user.click(screen.getByRole("button", { name: "Game" }));
    const noticeGroup = screen.getByRole("group", {
      name: "Pending target mix actions",
    });
    expect(within(noticeGroup).getAllByRole("button")).toHaveLength(1);
    await user.click(
      within(noticeGroup).getByRole("button", { name: "Discard" }),
    );

    expect(
      screen.queryByRole("group", { name: "Pending target mix actions" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  });

  it("keeps a pending edit when rotating to phone on another stage", async () => {
    const media = createMediaController(false);
    const user = await openOrchardLines("pending-rotate-other-stage");
    await user.click(screen.getByRole("button", { name: "Paytable" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    await user.click(inspector.getByRole("switch", { name: "Lock" }));
    const awardInput = inspector.getByLabelText("Award ×");
    await user.clear(awardInput);
    await user.type(awardInput, "9");

    await user.click(screen.getByRole("button", { name: "Targets" }));
    act(() => media.setPhone(true));

    // Pending edit survives rotation to phone on Targets!
    const noticeGroup = screen.getByRole("group", {
      name: "Pending paytable award actions",
    });
    await user.click(
      within(noticeGroup).getByRole("button", { name: "Apply & lock" }),
    );

    expect(
      screen.queryByRole("group", { name: "Pending paytable award actions" }),
    ).toBeNull();
    act(() => media.setPhone(false));
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("applies, discards, and rejects Reel frequencies from Targets, reopening Weights and arrangement on error", async () => {
    const user = await openOrchardLines("pending-reel-frequencies");
    await user.click(screen.getByRole("button", { name: "Reels" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    const summary = inspector.getByText("Weights and arrangement");
    await user.click(summary);
    const cherryWeight = inspector.getByLabelText("Cherry weight");
    await user.clear(cherryWeight);
    await user.type(cherryWeight, "-1");
    await user.click(summary);

    await user.click(screen.getByRole("button", { name: "Targets" }));
    const noticeGroup = screen.getByRole("group", {
      name: "Pending reel frequencies actions",
    });
    await user.click(
      within(noticeGroup).getByRole("button", {
        name: "Regenerate unlocked stops",
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Reels", level: 1 }),
      ).toBeVisible();
    });
    await waitFor(() => {
      expect(inspector.getByLabelText("Cherry weight")).toHaveFocus();
    });
    expect(inspector.getByRole("alert")).toBeVisible();

    // Fix value, switch to Targets, and apply cleanly.
    await user.clear(inspector.getByLabelText("Cherry weight"));
    await user.type(inspector.getByLabelText("Cherry weight"), "12");
    await user.click(screen.getByRole("button", { name: "Targets" }));
    await user.click(
      within(
        screen.getByRole("group", { name: "Pending reel frequencies actions" }),
      ).getByRole("button", { name: "Regenerate unlocked stops" }),
    );
    expect(
      screen.getByRole("heading", { name: "Payout mix", level: 1 }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("applies Win rules from Targets and names the pending edit actions when blocking a tour start", async () => {
    const user = await openOrchardLines("pending-win-rules-and-tour");
    await user.click(screen.getByRole("button", { name: "Win rules" }));
    await user.click(screen.getByRole("button", { name: /Line wins/i }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    const priority = inspector.getByLabelText("Priority");
    await user.clear(priority);
    await user.type(priority, "5");

    // Opening Tour while pending names Apply win rules and Discard rule edits.
    await user.click(screen.getByRole("button", { name: "Tour" }));
    expect(
      screen.getByText(/Use Apply win rules or Discard rule edits.*win rule/i),
    ).toBeVisible();
    await user.keyboard("{Escape}");

    // Switch to Targets and apply Win rules from the notice.
    await user.click(screen.getByRole("button", { name: "Targets" }));
    const noticeGroup = screen.getByRole("group", {
      name: "Pending win rule actions",
    });
    await user.click(
      within(noticeGroup).getByRole("button", { name: "Apply win rules" }),
    );
    expect(
      screen.getByRole("heading", { name: "Payout mix", level: 1 }),
    ).toBeVisible();
    expect(
      screen.queryByRole("group", { name: "Pending win rule actions" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  it("keeps stage-content independent weights unblocked on phone rotation and rejection", async () => {
    const media = createMediaController(false);
    const user = await openOrchardLines("pending-independent-weights");
    await user.click(screen.getByRole("button", { name: "Reels" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    await user.click(inspector.getByText("Draw source"));
    await user.selectOptions(
      inspector.getByLabelText("Draw source"),
      "independent",
    );

    const setupGroup = screen.getByRole("group", {
      name: "Independent weights",
    });
    const cherryWeight = within(setupGroup).getByLabelText("Cherry weight");
    await user.clear(cherryWeight);
    await user.type(cherryWeight, "-1");

    // Rotating to phone must NOT open a modal Inspector sheet over the stage form.
    act(() => media.setPhone(true));
    expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();
    expect(cherryWeight).toBeVisible();

    // More > Inspector must stay disabled so it cannot trap the user over the stage form.
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("button", { name: "Inspector" })).toBeDisabled();
    await user.keyboard("{Escape}");

    // Rejecting from Targets on phone navigates back to Reels without opening a sheet and focuses the field.
    await user.click(screen.getByRole("button", { name: "Targets" }));
    const noticeGroup = screen.getByRole("group", {
      name: "Pending independent weights actions",
    });
    await user.click(
      within(noticeGroup).getByRole("button", {
        name: "Apply weights",
      }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Reels", level: 1 }),
      ).toBeVisible();
    });
    expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();
    await waitFor(() => {
      expect(
        within(
          screen.getByRole("group", {
            name: "Independent weights",
          }),
        ).getByLabelText("Cherry weight"),
      ).toHaveFocus();
    });
  });

  it("focuses the exact offending field in Symbol settings for blank icon, too many groups, and out-of-bounds weight", async () => {
    const user = await openOrchardLines("pending-symbol-fields");
    await user.click(screen.getByRole("button", { name: "Symbols" }));
    await user.click(screen.getByRole("button", { name: "Diamond" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );
    await user.click(inspector.getByText("Symbol settings"));

    // 1. Blank icon -> focuses Icon or text, not Name.
    const iconInput = inspector.getByLabelText("Icon or text");
    await user.clear(iconInput);
    await user.click(screen.getByRole("button", { name: "Targets" }));
    await user.click(
      within(
        screen.getByRole("group", { name: "Pending symbol settings actions" }),
      ).getByRole("button", { name: "Apply changes" }),
    );
    await waitFor(() => {
      expect(inspector.getByLabelText("Icon or text")).toHaveFocus();
    });
    expect(inspector.getByLabelText("Icon or text")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await user.type(inspector.getByLabelText("Icon or text"), "◆");

    // 2. Too many groups (17) -> focuses Groups.
    const groupsInput = inspector.getByLabelText("Groups");
    await user.clear(groupsInput);
    await user.type(
      groupsInput,
      Array.from({ length: 17 }, (_, i) => `g${i + 1}`).join(", "),
    );
    await user.click(screen.getByRole("button", { name: "Targets" }));
    await user.click(
      within(
        screen.getByRole("group", { name: "Pending symbol settings actions" }),
      ).getByRole("button", { name: "Apply changes" }),
    );
    await waitFor(() => {
      expect(inspector.getByLabelText("Groups")).toHaveFocus();
    });
    expect(inspector.getByLabelText("Groups")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await user.clear(inspector.getByLabelText("Groups"));

    // 3. Out-of-bounds weight (Bounded min > value) -> focuses Rarity weight minimum.
    await user.selectOptions(
      inspector.getByLabelText("Rarity weight fit permission"),
      "Bounded",
    );
    const minWeight = inspector.getByLabelText("Rarity weight minimum");
    await user.clear(minWeight);
    await user.type(minWeight, "50");
    await user.click(screen.getByRole("button", { name: "Targets" }));
    await user.click(
      within(
        screen.getByRole("group", { name: "Pending symbol settings actions" }),
      ).getByRole("button", { name: "Apply changes" }),
    );
    await waitFor(() => {
      expect(inspector.getByLabelText("Rarity weight minimum")).toHaveFocus();
    });
    expect(inspector.getByLabelText("Rarity weight minimum")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("focuses Cell increment on rejected Set automatic and lets invalid Bounded Apply jump back to Minimum", async () => {
    const user = await openOrchardLines("pending-paytable-auto-and-bounds");
    await user.click(screen.getByRole("button", { name: "Paytable" }));
    const inspector = within(
      screen.getByRole("complementary", { name: "Inspector" }),
    );

    // 1. Auto 0.5x award with Cell increment 1 -> Set automatic rejects and focuses Cell increment (×).
    await user.click(
      screen.getByRole("button", { name: /^Cherry, 4 matches/u }),
    );
    await user.click(
      within(inspector.getByRole("group", { name: "Cell step" })).getByRole(
        "button",
        { name: "1×" },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Targets" }));
    await user.click(
      within(
        screen.getByRole("group", { name: "Pending paytable award actions" }),
      ).getByRole("button", { name: "Set automatic" }),
    );
    await waitFor(() => {
      expect(inspector.getByLabelText("Cell increment (×)")).toHaveFocus();
    });
    expect(inspector.getByLabelText("Cell increment (×)")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await user.click(
      within(
        screen.getByRole("group", { name: "Pending paytable award actions" }),
      ).getByRole("button", { name: "Discard" }),
    );

    // 2. Invalid Bounded bounds -> notice Apply bounds is enabled and jumps back to Minimum ×.
    await user.click(
      screen.getByRole("button", { name: /^Diamond, 4 matches/u }),
    );
    await user.selectOptions(
      inspector.getByLabelText("Optimizer control"),
      "Bounded",
    );
    await user.clear(inspector.getByLabelText("Minimum ×"));
    await user.type(inspector.getByLabelText("Minimum ×"), "2");
    await user.clear(inspector.getByLabelText("Maximum ×"));
    await user.type(inspector.getByLabelText("Maximum ×"), "2.2");
    await user.click(screen.getByRole("button", { name: "Targets" }));

    const noticeApply = within(
      screen.getByRole("group", { name: "Pending paytable award actions" }),
    ).getByRole("button", { name: "Apply bounds" });
    expect(noticeApply).toBeEnabled();
    await user.click(noticeApply);
    await waitFor(() => {
      expect(inspector.getByLabelText("Minimum ×")).toHaveFocus();
    });
    expect(inspector.getByRole("alert")).toBeVisible();
  });
});
