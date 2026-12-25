import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_STUDIO_PREFERENCES,
  STUDIO_PREFERENCES_STORAGE_KEY,
  acquirePreferencesSandbox,
  getPreferences,
  resetAudioEngineForTests,
  resetMotionSyncForTests,
  resetPreferences,
  useSyncMotionAttribute,
} from "../preferences/index";
import { PreferencesMenu } from "./preferences-menu";
import * as soundEngine from "../preferences/sound-engine";

function PreferencesMenuWithMotionSync(
  props: Parameters<typeof PreferencesMenu>[0],
) {
  useSyncMotionAttribute();
  return <PreferencesMenu {...props} />;
}

beforeEach(() => {
  window.localStorage.clear();
  resetPreferences();
  resetAudioEngineForTests();
  resetMotionSyncForTests();
  delete document.documentElement.dataset.motionPreference;
  delete document.documentElement.dataset.reducedMotion;
});

afterEach(() => {
  window.localStorage.clear();
  resetPreferences();
  resetAudioEngineForTests();
  resetMotionSyncForTests();
  vi.restoreAllMocks();
});

describe("PreferencesMenu", () => {
  it("opens as a desktop popover, closes on Escape, and restores focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<PreferencesMenu phone={false} wideToggleAvailable />);

    const trigger = screen.getByRole("button", { name: "Preferences" });
    expect(trigger).toHaveAttribute("data-tooltip", "Preferences");
    expect(trigger).not.toHaveAttribute("data-muted");
    expect(trigger.querySelector(".studio-prefs-muted-dot")).toBeNull();

    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });
    expect(dialog).toBeVisible();
    expect(dialog).toHaveClass("studio-prefs-popover");
    expect(
      within(dialog).queryByRole("button", { name: "Close preferences" }),
    ).toBeNull();
    expect(
      within(dialog).queryByText("Applies on screens ≥ 1260px"),
    ).toBeNull();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("opens as a modal phone bottom sheet with close button, Escape dismissal, and focus restoration", async () => {
    const user = userEvent.setup();
    render(<PreferencesMenu phone wideToggleAvailable={false} />);

    const trigger = screen.getByRole("button", { name: "Preferences" });
    await user.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });
    expect(dialog).toBeVisible();
    expect(dialog).toHaveClass("studio-preview-sheet", "studio-prefs-sheet");
    expect(
      within(dialog).getByText("Applies on screens ≥ 1260px"),
    ).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "Close preferences" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    expect(
      screen.getByRole("dialog", { name: "Studio preferences" }),
    ).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("controls master sound, muted badge dot, volume slider, Test preview, and per-category switches", async () => {
    const user = userEvent.setup();
    const playTestSpy = vi
      .spyOn(soundEngine, "playTestChime")
      .mockImplementation(() => undefined);

    render(<PreferencesMenu phone={false} />);
    const trigger = screen.getByRole("button", { name: "Preferences" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });

    const masterSwitch = within(dialog).getByRole("switch", {
      name: "Master sound",
    });
    const volumeSlider = within(dialog).getByRole("slider", {
      name: "Master volume",
    });
    const testBtn = within(dialog).getByRole("button", { name: "Test" });
    const playtestSwitch = within(dialog).getByRole("switch", {
      name: "Playtest spins & wins",
    });
    const generateSwitch = within(dialog).getByRole("switch", {
      name: "Generate bucket milestones",
    });
    const optimizeSwitch = within(dialog).getByRole("switch", {
      name: "Optimize GA breakthroughs & target",
    });

    expect(masterSwitch).toHaveAttribute("aria-checked", "true");
    expect(volumeSlider).toHaveValue("70");
    expect(within(dialog).getByText("70%")).toBeVisible();
    expect(testBtn).toBeEnabled();
    expect(playtestSwitch).toHaveAttribute("aria-checked", "true");
    expect(generateSwitch).toHaveAttribute("aria-checked", "true");
    expect(optimizeSwitch).toHaveAttribute("aria-checked", "false");

    await user.click(testBtn);
    expect(playTestSpy).toHaveBeenCalledTimes(1);

    // Adjust volume to 0 -> disables Test button.
    fireEvent.change(volumeSlider, { target: { value: "0" } });
    expect(within(dialog).getByText("0%")).toBeVisible();
    expect(getPreferences().sound.volume).toBe(0);
    expect(testBtn).toBeDisabled();

    // Raise volume to 85% -> re-enables Test button.
    fireEvent.change(volumeSlider, { target: { value: "85" } });
    expect(within(dialog).getByText("85%")).toBeVisible();
    expect(getPreferences().sound.volume).toBeCloseTo(0.85, 5);
    expect(testBtn).toBeEnabled();

    // Mute master sound -> shows muted indicator dot & note, disables Test, keeps categories toggleable.
    await user.click(masterSwitch);
    expect(masterSwitch).toHaveAttribute("aria-checked", "false");
    expect(trigger).toHaveAttribute("data-muted", "true");
    expect(trigger.querySelector(".studio-prefs-muted-dot")).not.toBeNull();
    expect(within(dialog).getByText("Muted by master sound")).toBeVisible();
    expect(testBtn).toBeDisabled();

    await user.click(optimizeSwitch);
    expect(optimizeSwitch).toHaveAttribute("aria-checked", "true");
    expect(getPreferences().sound.categories.optimization).toBe(true);

    await user.click(playtestSwitch);
    expect(playtestSwitch).toHaveAttribute("aria-checked", "false");
    expect(getPreferences().sound.categories.playtest).toBe(false);
  });

  it("updates motion radiogroup and root data-reduced-motion attribute, plus layout width", async () => {
    const user = userEvent.setup();
    render(<PreferencesMenuWithMotionSync phone={false} />);

    await user.click(screen.getByRole("button", { name: "Preferences" }));
    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });

    const motionGroup = within(dialog).getByRole("radiogroup", {
      name: "Motion",
    });
    const systemRadio = within(motionGroup).getByRole("radio", {
      name: "System",
    });
    const reducedRadio = within(motionGroup).getByRole("radio", {
      name: "Reduced",
    });
    const fullRadio = within(motionGroup).getByRole("radio", { name: "Full" });

    expect(systemRadio).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.dataset.motionPreference).toBe("system");

    await user.click(reducedRadio);
    expect(reducedRadio).toHaveAttribute("aria-checked", "true");
    expect(getPreferences().motion).toBe("reduced");
    expect(document.documentElement.dataset.motionPreference).toBe("reduced");
    expect(document.documentElement.dataset.reducedMotion).toBe("true");

    // Keyboard arrow navigation cycles Full -> System cleanly.
    await user.keyboard("{ArrowRight}");
    expect(fullRadio).toHaveAttribute("aria-checked", "true");
    expect(fullRadio).toHaveFocus();
    expect(getPreferences().motion).toBe("full");
    expect(document.documentElement.dataset.reducedMotion).toBe("false");

    const layoutGroup = within(dialog).getByRole("radiogroup", {
      name: "Desktop layout width",
    });
    await user.click(
      within(layoutGroup).getByRole("radio", { name: "Centered" }),
    );
    expect(getPreferences().layoutWidth).toBe("centered");
  });

  it("configures currency, base stake presets and clamped input, metric precision, and Reset to defaults", async () => {
    const user = userEvent.setup();
    render(<PreferencesMenu phone={false} />);

    await user.click(screen.getByRole("button", { name: "Preferences" }));
    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });

    const resetBtn = within(dialog).getByRole("button", {
      name: "Reset to defaults",
    });
    expect(resetBtn).toBeDisabled();
    expect(within(dialog).queryByLabelText("Currency")).toBeNull();

    const unitsGroup = within(dialog).getByRole("radiogroup", {
      name: "Payout units",
    });
    await user.click(
      within(unitsGroup).getByRole("radio", { name: "Currency" }),
    );

    expect(
      within(dialog).getByText(
        "Display only — math, inputs & exports stay exact 1×",
      ),
    ).toBeVisible();
    expect(resetBtn).toBeEnabled();

    const currencySelect = within(dialog).getByRole("combobox", {
      name: "Currency",
    });
    await user.selectOptions(currencySelect, "EUR");
    expect(getPreferences().display.currency).toBe("EUR");

    await user.click(within(dialog).getByRole("button", { name: "€5" }));
    expect(getPreferences().display.baseStake).toBe(5);

    const stakeInput = within(dialog).getByRole("spinbutton", {
      name: "Base stake",
    });
    expect(stakeInput).toHaveValue(5);

    // Values above MAX_BASE_STAKE never commit mid-edit; they clamp on blur.
    await user.clear(stakeInput);
    await user.type(stakeInput, "25000");
    expect(stakeInput).toHaveValue(25_000);
    expect(getPreferences().display.baseStake).toBe(2_500);
    fireEvent.blur(stakeInput);
    expect(stakeInput).toHaveValue(10_000);
    expect(getPreferences().display.baseStake).toBe(10_000);

    // Switching to JPY shows JPY stake presets.
    await user.selectOptions(currencySelect, "JPY");
    await user.click(within(dialog).getByRole("button", { name: "¥500" }));
    expect(getPreferences().display.baseStake).toBe(500);

    // Invalid empty input reverts to last valid stake on blur.
    await user.clear(stakeInput);
    fireEvent.blur(stakeInput);
    expect(stakeInput).toHaveValue(500);
    expect(getPreferences().display.baseStake).toBe(500);

    const precisionGroup = within(dialog).getByRole("radiogroup", {
      name: "Metric precision",
    });
    await user.click(
      within(precisionGroup).getByRole("radio", { name: "High (4 dec.)" }),
    );
    expect(getPreferences().display.precision).toBe("high");

    // Reset restores all defaults and disables itself.
    await user.click(resetBtn);
    expect(getPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
    expect(resetBtn).toBeDisabled();
    expect(within(dialog).queryByLabelText("Currency")).toBeNull();
  });

  it("never commits a base stake below one cent (or one yen) and clamps it on blur", async () => {
    const user = userEvent.setup();
    render(<PreferencesMenu phone={false} />);

    await user.click(screen.getByRole("button", { name: "Preferences" }));
    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });
    await user.click(
      within(
        within(dialog).getByRole("radiogroup", { name: "Payout units" }),
      ).getByRole("radio", { name: "Currency" }),
    );
    const stakeInput = within(dialog).getByRole("spinbutton", {
      name: "Base stake",
    });
    expect(stakeInput).toHaveAttribute("min", "0.01");

    await user.clear(stakeInput);
    await user.type(stakeInput, "0.0000001");
    expect(getPreferences().display.baseStake).toBe(1);
    fireEvent.blur(stakeInput);
    expect(stakeInput).toHaveValue(0.01);
    expect(getPreferences().display.baseStake).toBe(0.01);

    fireEvent.change(stakeInput, { target: { value: "1e-7" } });
    expect(getPreferences().display.baseStake).toBe(0.01);
    fireEvent.blur(stakeInput);
    expect(getPreferences().display.baseStake).toBe(0.01);

    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Currency" }),
      "JPY",
    );
    expect(stakeInput).toHaveAttribute("min", "1");
    expect(getPreferences().display.baseStake).toBe(1);
    fireEvent.change(stakeInput, { target: { value: "0.5" } });
    expect(getPreferences().display.baseStake).toBe(1);
    fireEvent.blur(stakeInput);
    expect(stakeInput).toHaveValue(1);
    expect(getPreferences().display.baseStake).toBe(1);
  });

  it("raises a sub-yen base stake to ¥1 when switching currency to JPY", async () => {
    const user = userEvent.setup();
    render(<PreferencesMenu phone={false} />);

    await user.click(screen.getByRole("button", { name: "Preferences" }));
    const dialog = screen.getByRole("dialog", { name: "Studio preferences" });
    await user.click(
      within(
        within(dialog).getByRole("radiogroup", { name: "Payout units" }),
      ).getByRole("radio", { name: "Currency" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "$0.20" }));
    expect(getPreferences().display.baseStake).toBe(0.2);

    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Currency" }),
      "JPY",
    );
    expect(getPreferences().display).toMatchObject({
      currency: "JPY",
      baseStake: 1,
    });
    expect(
      within(dialog).getByRole("spinbutton", { name: "Base stake" }),
    ).toHaveValue(1);

    // Switching back keeps the raised stake rather than restoring 0.2.
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Currency" }),
      "USD",
    );
    expect(getPreferences().display.baseStake).toBe(1);
  });

  it("wraps the Tour sandbox badge under the title so the phone close button stays in view", async () => {
    const user = userEvent.setup();
    const release = acquirePreferencesSandbox();
    try {
      render(<PreferencesMenu phone sandbox />);
      await user.click(screen.getByRole("button", { name: "Preferences" }));
      const dialog = screen.getByRole("dialog", {
        name: "Studio preferences",
      });
      const badge = within(dialog).getByText("Tour sandbox · session only");
      const titleGroup = badge.closest(".studio-prefs-head-title");
      expect(titleGroup).not.toBeNull();
      expect(titleGroup).toContainElement(
        within(dialog).getByRole("heading", { name: "Preferences" }),
      );
      const close = within(dialog).getByRole("button", {
        name: "Close preferences",
      });
      expect(titleGroup).not.toContainElement(close);
      expect(close.parentElement).toBe(titleGroup?.parentElement);
    } finally {
      release();
    }
  });

  it("shows Tour sandbox badge and performs zero localStorage writes while sandbox lease is active", async () => {
    const user = userEvent.setup();
    const release = acquirePreferencesSandbox();
    try {
      render(<PreferencesMenu phone={false} sandbox />);
      await user.click(screen.getByRole("button", { name: "Preferences" }));
      const dialog = screen.getByRole("dialog", {
        name: "Studio preferences",
      });
      expect(
        within(dialog).getByText("Tour sandbox · session only"),
      ).toBeVisible();

      await user.click(
        within(dialog).getByRole("switch", { name: "Master sound" }),
      );
      expect(getPreferences().sound.enabled).toBe(false);
      expect(window.localStorage.getItem(STUDIO_PREFERENCES_STORAGE_KEY)).toBe(
        null,
      );
    } finally {
      release();
    }
    expect(getPreferences().sound.enabled).toBe(true);
  });
});
