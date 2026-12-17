import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { StudioPreviewEntry, StudioPreviewHost } from "./host";
import { studioPreviewRegistry } from "./production";
import { phoneMediaQuery } from "./sticky-chrome";

const originalMatchMedia = Object.getOwnPropertyDescriptor(
  window,
  "matchMedia",
);

afterEach(() => {
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", originalMatchMedia);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
});

function stubPhoneViewport(isPhone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query === phoneMediaQuery ? isPhone : false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

it("portals Properties into the right rail, edits via option pills and custom values with undo/redo, and syncs numbered Rules", async () => {
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="features-unit">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );

  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  const flow = screen.getByRole("group", { name: "Feature flow" });
  expect(flow.querySelector("svg")).not.toBeNull();
  expect(flow).toHaveTextContent("3+ Stars");
  expect(flow).toHaveTextContent("Free Spins");
  expect(flow).toHaveTextContent("Retrigger +3");

  // Properties live in the single right-rail <aside>, not inline in the card.
  const inspector = within(
    screen.getByRole("complementary", { name: "Inspector" }),
  );
  expect(
    inspector.getByRole("heading", { name: "Entry trigger" }),
  ).toBeVisible();

  // Instant option pill edit commits cleanly and supports single-step undo/redo.
  const spinsGroup = inspector.getByRole("group", {
    name: "Free spins awarded presets",
  });
  await user.click(within(spinsGroup).getByRole("button", { name: "5" }));
  expect(flow).toHaveTextContent("5 spins");

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(flow).toHaveTextContent("2 spins");
  await user.click(screen.getByRole("button", { name: "Redo" }));
  expect(flow).toHaveTextContent("5 spins");

  // Non-preset valid values remain editable via Custom values and auto-open.
  await user.click(inspector.getByText("Custom values"));
  const thresholdInput = inspector.getByLabelText("Entry threshold");
  await user.clear(thresholdInput);
  await user.type(thresholdInput, "15");
  await user.click(
    inspector.getByRole("button", { name: "Apply custom values" }),
  );
  expect(flow).toHaveTextContent("15+ Stars");
  expect(inspector.getByLabelText("Entry threshold")).toHaveValue(15);

  // Switch to Rules tab: clickable 01-05 numbered cards synchronized with inspector.
  await user.click(screen.getByRole("button", { name: "Rules" }));
  const rulesList = screen.getByRole("list", { name: "Ordered feature rules" });
  const ruleButtons = within(rulesList).getAllByRole("button");
  expect(ruleButtons).toHaveLength(5);
  expect(ruleButtons[0]).toHaveAttribute("aria-pressed", "true");
  expect(ruleButtons[0]).toHaveTextContent("Entry trigger");

  await user.click(
    within(rulesList).getByRole("button", { name: /Win multiplier/ }),
  );
  expect(
    inspector.getByRole("heading", { name: "Win multiplier" }),
  ).toBeVisible();
  const incGroup = inspector.getByRole("group", {
    name: "Increase by presets",
  });
  await user.click(within(incGroup).getByRole("button", { name: "2×" }));
  expect(
    within(rulesList).getByRole("button", { name: /Win multiplier/ }),
  ).toHaveTextContent("+2×");
});

it("opens immediate 5×3 Test replay and steps without opening the phone modal sheet", async () => {
  stubPhoneViewport(true);
  const user = userEvent.setup();
  render(
    <StudioPreviewHost registry={studioPreviewRegistry} viewer="features-phone">
      <StudioPreviewEntry />
    </StudioPreviewHost>,
  );

  await user.click(screen.getByRole("button", { name: "Start 5×3 Lines" }));
  await user.click(screen.getByRole("button", { name: "Features" }));
  await user.click(screen.getByRole("button", { name: "Enable Free Spins" }));

  // Explicit flow node tap opens the phone modal inspector sheet.
  const flow = screen.getByRole("group", { name: "Feature flow" });
  await user.click(within(flow).getByRole("button", { name: /^Retrigger/ }));
  const sheet = screen.getByRole("dialog", { name: "Inspector" });
  expect(
    within(sheet).getByRole("heading", { name: "Retrigger" }),
  ).toBeVisible();
  await user.click(within(sheet).getByRole("button", { name: "Close panels" }));
  expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();

  // Test round CTA opens immediate 5×3 replay.
  await user.click(screen.getByRole("button", { name: "Test round →" }));
  const replay = screen.getByRole("region", {
    name: "Free Spins sample replay",
  });
  expect(replay).toHaveTextContent("Paid spin");
  expect(replay).toHaveTextContent("Spin award");
  expect(replay).toHaveTextContent("Multiplier");
  expect(replay).toHaveTextContent("Round total");

  // Stepping updates replay state without opening the phone modal sheet.
  await user.click(within(replay).getByRole("button", { name: "Step →" }));
  expect(replay).toHaveTextContent("Free spin 1");
  expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();
  await user.click(within(replay).getByRole("button", { name: "← Back" }));
  expect(replay).toHaveTextContent("Paid spin");
  expect(screen.queryByRole("dialog", { name: "Inspector" })).toBeNull();
});
