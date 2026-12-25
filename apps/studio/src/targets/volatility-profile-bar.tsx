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
  lessThan,
  type AllocationFraction,
} from "../round-contract/allocation-fraction";
import type {
  LinesAllocationInput,
  LinesAllocationLedger,
} from "../model/lines-allocation";
import { sameValue } from "../model/live-mix";
import { decimalText, percent } from "../model/live-mix-display";
import { usePhoneLayout } from "../stage-kit/sticky-chrome";
import {
  MAX_TARGET_RTP,
  MIN_TARGET_RTP,
  TARGET_RTP_PRESETS,
  VOLATILITY_PROFILES,
  buildVolatilityMix,
  getVolatilityProfile,
  mixVolatilitySigma,
  parseTargetRtpPercent,
  rescaleMixRtp,
} from "../model/volatility-profiles";
import type { VolatilityProfileId } from "../model/volatility-profiles";
import { useDismissable } from "../stage-kit/dismissal";

const DEFAULT_PROFILE_RTP = fraction(96n, 100n);

function formatSigma(sigma: number | null): string {
  return sigma === null ? "—" : `${sigma.toFixed(2)}×`;
}

function activeRtpForProfile(
  contribution: AllocationFraction | null,
): AllocationFraction {
  if (
    contribution &&
    !lessThan(contribution, MIN_TARGET_RTP) &&
    !lessThan(MAX_TARGET_RTP, contribution)
  ) {
    return contribution;
  }
  return DEFAULT_PROFILE_RTP;
}

function sameMinima(
  left: LinesAllocationInput["zero"]["minima"],
  right: LinesAllocationInput["zero"]["minima"],
): boolean {
  return (
    (left?.distinctSeeds ?? undefined) ===
      (right?.distinctSeeds ?? undefined) &&
    (left?.grids ?? undefined) === (right?.grids ?? undefined) &&
    (left?.patterns ?? undefined) === (right?.patterns ?? undefined) &&
    (left?.experiences ?? undefined) === (right?.experiences ?? undefined)
  );
}

function matchesCanonicalProfileMetadata(
  actual: LinesAllocationInput,
  canonical: LinesAllocationInput,
): boolean {
  if (
    actual.zero.share.kind !== canonical.zero.share.kind ||
    !sameMinima(actual.zero.minima, canonical.zero.minima) ||
    actual.ranges.length !== canonical.ranges.length
  ) {
    return false;
  }
  for (let i = 0; i < actual.ranges.length; i++) {
    const a = actual.ranges[i]!;
    const c = canonical.ranges[i]!;
    if (
      a.share.kind !== c.share.kind ||
      !sameMinima(a.minima, c.minima) ||
      a.remainder.share.kind !== c.remainder.share.kind ||
      !sameMinima(a.remainder.minima, c.remainder.minima) ||
      a.exacts.length !== c.exacts.length
    ) {
      return false;
    }
    for (let j = 0; j < a.exacts.length; j++) {
      const ae = a.exacts[j]!;
      const ce = c.exacts[j]!;
      if (
        ae.payout !== ce.payout ||
        ae.share.kind !== ce.share.kind ||
        !sameMinima(ae.minima, ce.minima)
      ) {
        return false;
      }
    }
  }
  return true;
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

  function applyProfile(profileId: VolatilityProfileId) {
    if (pending) return;
    const profile = getVolatilityProfile(profileId);
    const nextRtp = activeRtpForProfile(ledger.contribution);
    if (
      activeProfile === profileId &&
      ledger.contribution !== null &&
      sameValue(ledger.contribution, nextRtp)
    ) {
      setVisibleError(null);
      setCustomRtpText(null);
      return;
    }
    try {
      const nextTargets = buildVolatilityMix(profileId, nextRtp, {
        cap: targets.cap,
        wager,
        naturalLimit,
        ...(targets.roundTargets ? { roundTargets: targets.roundTargets } : {}),
      });
      setVisibleError(null);
      setCustomRtpText(null);
      draft.edit(
        `Apply ${profile.label} volatility (${percent(nextRtp)} RTP)`,
        (value) => withActiveTargets(value, nextTargets),
      );
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setVisibleError(error.message);
    }
  }

  function applyTargetRtp(nextRtp: AllocationFraction) {
    if (pending) return;
    try {
      let useCanonicalProfile = false;
      if (activeProfile !== null && ledger.contribution !== null) {
        try {
          const canonical = buildVolatilityMix(
            activeProfile,
            ledger.contribution,
            {
              cap: targets.cap,
              wager,
              naturalLimit,
              ...(targets.roundTargets
                ? { roundTargets: targets.roundTargets }
                : {}),
            },
          );
          useCanonicalProfile = matchesCanonicalProfileMetadata(
            targets,
            canonical,
          );
        } catch {
          useCanonicalProfile = false;
        }
      }
      const nextTargets =
        useCanonicalProfile && activeProfile !== null
          ? buildVolatilityMix(activeProfile, nextRtp, {
              cap: targets.cap,
              wager,
              naturalLimit,
              ...(targets.roundTargets
                ? { roundTargets: targets.roundTargets }
                : {}),
            })
          : rescaleMixRtp(targets, nextRtp, wager, naturalLimit);
      setVisibleError(null);
      setCustomRtpText(null);
      if (
        ledger.contribution !== null &&
        sameValue(ledger.contribution, nextRtp)
      ) {
        return;
      }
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
          <button
            key={preset}
            type="button"
            className="studio-preview-outline studio-mix-vol-rtp-btn"
            aria-pressed={active}
            disabled={pending}
            onClick={() => applyTargetRtp(presetFraction)}
          >
            {preset}%
          </button>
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
        <button
          type="submit"
          className="studio-preview-outline"
          disabled={pending}
        >
          Apply RTP
        </button>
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
      <section
        className="ui-panel studio-payout-shape studio-mix-vol-card"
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
                className="button button-secondary"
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
                    className="button studio-payout-custom"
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
              className="ui-scrim ui-confirm-scrim"
              data-studio-dialog=""
            />
            <Dialog.Content
              className="studio-preview ui-dialog ui-dialog-sheet studio-payout-shape-dialog studio-mix-vol-card"
              aria-describedby={undefined}
              data-studio-dialog=""
            >
              <div className="studio-target-tool-head">
                <Dialog.Title className="ui-heading">
                  {phone ? "Volatility & Target RTP" : "Custom RTP"}
                </Dialog.Title>
                <Dialog.Close className="button button-secondary">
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
      </section>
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
