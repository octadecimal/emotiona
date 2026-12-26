import { dialogClassName } from "@slotbench/ui/dialog";
import { buttonClassName, Button } from "@slotbench/ui/button";
import { Panel } from "@slotbench/ui/panel";
import * as Dialog from "@radix-ui/react-dialog";
import { useId, useMemo, useState } from "react";
import { useStudioValue } from "../model/draft";
import type { StudioDraft } from "../model/draft";
import type { LinesDraft } from "../model/lines-draft";
import {
  resolveActiveTargets,
  withActiveTargets,
} from "../model/active-targets";
import {
  fraction,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import type { LinesAllocationLedger } from "../model/lines-allocation";
import { sameValue } from "../model/live-mix";
import { decimalText, percent } from "../model/live-mix-display";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import {
  TARGET_RTP_PRESETS,
  VOLATILITY_PROFILES,
  getVolatilityProfile,
  mixVolatilitySigma,
  parseTargetRtpPercent,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";
import { useDismissable } from "../stage-kit/dismissal";
import { profileMix, rtpMix } from "./target-changes";

function formatSigma(sigma: number | null): string {
  return sigma === null ? "—" : `${sigma.toFixed(2)}×`;
}

export function VolatilityProfileBar({
  draft,
  ledger,
  pending,
  activeProfile,
  condensed,
}: {
  draft: StudioDraft<LinesDraft>;
  ledger: LinesAllocationLedger;
  pending: boolean;
  activeProfile: VolatilityProfileId | null;
  condensed: boolean;
}) {
  const revision = useStudioValue(draft.revision);
  const activeTarget = useMemo(
    () => resolveActiveTargets(revision.value),
    [revision.value],
  );
  const targets = activeTarget.mix;
  const wager = activeTarget.wager;
  const naturalLimit =
    revision.value.maximumReturnPolicy?.kind === "natural-limit";
  const headingId = useId();
  const rtpInputId = useId();

  const phone = usePhoneLayout();
  const [editing, setEditing] = useState(false);

  const [prevRevision, setPrevRevision] = useState(revision);
  const [customRtpText, setCustomRtpText] = useState<string | null>(null);
  const [visibleError, setVisibleError] = useState<string | null>(null);

  const changeEditing = (open: boolean) => {
    setEditing(open);
    setVisibleError(null);
    setCustomRtpText(null);
  };
  const editorShown = useDismissable(editing, () => changeEditing(false));

  if (prevRevision !== revision) {
    setPrevRevision(revision);
    setCustomRtpText(null);
    setVisibleError(null);
  }

  const displayedRtpText =
    customRtpText !== null
      ? customRtpText
      : ledger.contribution
        ? decimalText(ledger.contribution, 100n).replace(/^</u, "")
        : "96";

  const activeProfileDef = activeProfile
    ? getVolatilityProfile(activeProfile)
    : null;

  const current = {
    mix: targets,
    wager,
    naturalLimit,
    contribution: ledger.contribution,
    activeProfile,
  };

  function applyProfile(profileId: VolatilityProfileId) {
    if (pending) return;
    const profile = getVolatilityProfile(profileId);
    try {
      const next = profileMix(current, profileId);
      setVisibleError(null);
      setCustomRtpText(null);
      if (!next) return;
      draft.edit(
        `Apply ${profile.label} volatility (${percent(next.rtp)} RTP)`,
        (value) => withActiveTargets(value, next.mix),
      );
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setVisibleError(error.message);
    }
  }

  function applyTargetRtp(nextRtp: AllocationFraction) {
    if (pending) return;
    try {
      const nextTargets = rtpMix(current, nextRtp);
      setVisibleError(null);
      setCustomRtpText(null);
      if (!nextTargets) return;
      draft.edit(`Set Target RTP to ${percent(nextRtp)}`, (value) =>
        withActiveTargets(value, nextTargets),
      );
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setVisibleError(error.message);
    }
  }

  function handleCustomRtpSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    try {
      const parsed = parseTargetRtpPercent(displayedRtpText);
      applyTargetRtp(parsed);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setVisibleError(error.message);
    }
  }

  const profiles = (
    <div
      className="studio-mix-vol-profiles"
      role="group"
      aria-label="Volatility profiles"
    >
      {VOLATILITY_PROFILES.map((profile) => {
        const active = activeProfile === profile.id;
        return (
          <button
            key={profile.id}
            type="button"
            className="studio-mix-vol-profile"
            aria-pressed={active}
            title={profile.summary}
            disabled={pending}
            onClick={() => applyProfile(profile.id)}
          >
            <strong>{profile.label}</strong>{" "}
            <small>
              {percent(profile.hitRate)}{" "}
              <span className="studio-mix-vol-hits">hits</span>
            </small>
          </button>
        );
      })}
    </div>
  );
  const presets = (
    <div
      className="studio-mix-vol-rtp-presets"
      role="group"
      aria-label="Target RTP presets"
    >
      {TARGET_RTP_PRESETS.map((preset) => {
        const presetFraction = fraction(BigInt(preset), 100n);
        const active =
          ledger.contribution !== null &&
          sameValue(ledger.contribution, presetFraction);
        return (
          <Button
            key={preset}
            type="button"
            variant="secondary"
            wrap
            className="studio-mix-vol-rtp-btn"
            aria-pressed={active}
            disabled={pending}
            onClick={() => applyTargetRtp(presetFraction)}
          >
            {preset}%
          </Button>
        );
      })}
    </div>
  );
  const customForm = (
    <form className="studio-mix-vol-rtp-form" onSubmit={handleCustomRtpSubmit}>
      <label htmlFor={rtpInputId}>Custom RTP (%)</label>
      <div className="studio-mix-vol-rtp-input-wrap">
        <input
          id={rtpInputId}
          type="text"
          inputMode="decimal"
          value={displayedRtpText}
          aria-invalid={visibleError ? true : undefined}
          disabled={pending}
          onChange={(event) => {
            setCustomRtpText(event.currentTarget.value);
            if (visibleError) setVisibleError(null);
          }}
        />
        <Button type="submit" variant="secondary" wrap disabled={pending}>
          Apply RTP
        </Button>
      </div>
    </form>
  );
  const error = visibleError && (
    <div className="studio-mix-feedback bad" role="alert">
      <p>{visibleError}</p>
    </div>
  );

  if (condensed) {
    return (
      <Panel
        className="studio-payout-shape studio-mix-vol-card"
        aria-label="Volatility & Target RTP"
      >
        <Dialog.Root open={editorShown} onOpenChange={changeEditing}>
          {phone ? (
            <>
              <div className="studio-payout-shape-summary">
                <span className="ui-label">Shape</span>
                <b>
                  {activeProfileDef?.label ?? "Custom"} volatility ·{" "}
                  {percent(ledger.contribution)} RTP
                </b>
              </div>
              <Dialog.Trigger
                className={buttonClassName({ variant: "secondary" })}
                disabled={pending}
              >
                Change
              </Dialog.Trigger>
            </>
          ) : (
            <>
              <div className="studio-payout-shape-control">
                <span className="ui-label">
                  Volatility
                  <span className="studio-mix-vol-unit" aria-hidden="true">
                    hit rate
                  </span>
                </span>
                {profiles}
              </div>
              <div className="studio-payout-shape-control">
                <span className="ui-label">RTP</span>
                <div className="studio-payout-rtp-options">
                  {presets}
                  <Dialog.Trigger
                    className={buttonClassName({
                      className: "studio-payout-custom",
                    })}
                    disabled={pending}
                  >
                    Custom
                  </Dialog.Trigger>
                </div>
              </div>
            </>
          )}
          {!phone && !editing && error}
          <Dialog.Portal>
            <Dialog.Overlay
              className={dialogClassName({ part: "modalBackdrop" })}
              data-studio-dialog=""
            />
            <Dialog.Content
              className={dialogClassName({
                part: "sheet",
                className:
                  "studio-preview studio-payout-shape-dialog studio-mix-vol-card",
              })}
              aria-describedby={undefined}
              data-studio-dialog=""
            >
              <div className="studio-target-tool-head">
                <Dialog.Title className="ui-heading">
                  {phone ? "Volatility & Target RTP" : "Custom RTP"}
                </Dialog.Title>
                <Dialog.Close
                  className={buttonClassName({ variant: "secondary" })}
                >
                  Done
                </Dialog.Close>
              </div>
              {phone && (
                <>
                  {profiles}
                  {presets}
                </>
              )}
              {customForm}
              {error}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </Panel>
    );
  }

  const sigma = formatSigma(mixVolatilitySigma(ledger, wager));
  return (
    <section
      className="studio-preview-card studio-mix-vol-card"
      aria-labelledby={headingId}
    >
      <div className="studio-mix-vol-head">
        <div className="studio-mix-vol-title">
          <h2 id={headingId}>Volatility &amp; Target RTP</h2>
          <span className="studio-mix-vol-caption">
            {activeProfileDef?.summary ?? "Custom payout shape"}
          </span>
        </div>
        <div
          className="studio-mix-vol-sigma"
          aria-label={`Theoretical volatility sigma ${sigma}`}
        >
          <span>Theoretical σ</span>
          <strong>{sigma}</strong>
        </div>
      </div>
      {profiles}
      <div className="studio-mix-vol-rtp-row">
        {presets}
        {customForm}
      </div>
      {error}
    </section>
  );
}
