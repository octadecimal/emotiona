//! Canonical, deterministic PAR sheet IR and builders for `v1`, `v3`–`v8` games.

pub mod analysis;
pub mod csv;
mod format;
pub mod html;
pub mod markdown;
pub mod modes;
pub mod stats;

#[cfg(test)]
mod renderer_tests;
#[cfg(test)]
mod tests;

use std::fmt;

use emotiona_contract::{
    Amount,
    composed::{GridDimensions, WagerMode},
    generation::{self, Discovery, Generation},
    maximum_return::MaximumReturnPolicy,
    resolution::ResolvedSnapshot,
};
use serde::{Deserialize, Serialize};

use crate::{
    EventCapability, Origin, RunPackage, required_event_capabilities, visual_kit::ParSheetVisuals,
};

pub use analysis::{
    AwardAttribution, BreakdownSummary, BucketCoverage, FeaturePerformance, ModeRtpEntry,
    NaturalDistribution, RuleRtpEntry, SymbolRtpEntry, TagContribution, UnexaminedBudget,
    VerificationEligibility, VerificationSummary,
};
pub use csv::{render_csv, write_csv};
pub use html::{HTML_META_CSP, HTML_META_CSP_WITH_IMAGES, render_html, write_html};
pub use markdown::{render_markdown, write_markdown};
pub use modes::{
    CoinValueEntry, CoinValueTable, FeatureBehaviorSpec, FeatureSpec, GridActionSpec,
    GridEffectsSpec, IndependentWeightEntry, IndependentWeightsSpec, LayoutSpec, ModeInheritance,
    ModeSpec, MultiplierSpec, PaylineSpec, PaytableAmount, PaytableRow, ReelStripMatrix,
    RefillWeightEntry, RuleAwardSpec, RuleSpec, SectionInheritance, SourceSpec, SymbolRole,
    SymbolStopRow, WildSpec, WinRulesSpec,
};
pub use stats::{
    DistributionSummary, PAR_VOLATILITY_Z, PayoutBand, PayoutLedgerEntry, Quantiles, TailOdd,
    WAGER, WeightedOutcome, format_wager_multiple, ratio_to_f64, share_to_f64,
    summarize_distribution, summarize_distribution_for_wager,
};

pub const PAR_SHEET_SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_ENUMERATION_LIMIT: u64 = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ParSheetScope {
    DraftSpec,
    VerifiedRun,
    DevelopmentRun,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParSheetOptions {
    #[serde(default)]
    pub include_reel_strips: bool,
    #[serde(default)]
    pub include_payout_ledger: bool,
    /// Omitted from JSON when false, so sheets without visuals keep their bytes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub include_visual_kit: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParSheetProvenance {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_digest: Option<String>,
}

impl From<&Origin> for ParSheetProvenance {
    fn from(origin: &Origin) -> Self {
        Self {
            run_id: Some(origin.run_id.clone()),
            revision_id: origin.revision_id.clone(),
            input_digest: Some(origin.input_digest.clone()),
            result_digest: Some(origin.result_digest.clone()),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParSheetMetadata {
    pub title: String,
    pub definition_id: String,
    pub base_mode_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provenance: Option<ParSheetProvenance>,
    pub math_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub distribution_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_hash: Option<String>,
    pub evaluator_version: u32,
    pub stream_version: u32,
    pub required_event_capabilities: Vec<EventCapability>,
    pub dimensions: GridDimensions,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout: Option<LayoutSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maximum_return_policy: Option<MaximumReturnPolicy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap_multiple: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wager: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wager_multiple: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wager_mode: Option<WagerMode>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParSheet {
    pub schema_version: u32,
    pub scope: ParSheetScope,
    pub options: ParSheetOptions,
    pub metadata: ParSheetMetadata,
    pub modes: Vec<ModeSpec>,
    pub features: Vec<FeatureSpec>,
    pub natural: NaturalDistribution,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub planned: Option<DistributionSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub final_pool: Option<DistributionSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub breakdown: Option<BreakdownSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verification: Option<VerificationSummary>,
    /// Presentation only. Never part of the math identity.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visuals: Option<ParSheetVisuals>,
}

#[derive(Debug)]
pub enum ParSheetError {
    InvalidCap,
    InvalidEnumerationLimit,
    StaleIdentity,
    UnsupportedEvaluator(String),
    EnumerationOverflow,
    Generation(generation::Error),
}

impl fmt::Display for ParSheetError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidCap => f.write_str("cap must be greater than zero"),
            Self::InvalidEnumerationLimit => {
                f.write_str("enumeration limit must be greater than zero")
            }
            Self::StaleIdentity => {
                f.write_str("snapshot identity disagrees with the frozen generation run")
            }
            Self::UnsupportedEvaluator(msg) => write!(f, "unsupported evaluator: {msg}"),
            Self::EnumerationOverflow => f.write_str("enumerated award overflow"),
            Self::Generation(err) => write!(f, "generation error: {err:?}"),
        }
    }
}

impl std::error::Error for ParSheetError {}

impl From<generation::Error> for ParSheetError {
    fn from(err: generation::Error) -> Self {
        Self::Generation(err)
    }
}

fn resolve_title(snapshot: &ResolvedSnapshot, explicit: Option<&str>) -> String {
    if let Some(title) = explicit.map(str::trim).filter(|t| !t.is_empty()) {
        return title.to_owned();
    }
    if let Some(label) = snapshot
        .presentation()
        .map(|p| p.label.trim())
        .filter(|l| !l.is_empty())
    {
        return label.to_owned();
    }
    snapshot.snapshot().definition.id.clone()
}

impl ParSheet {
    /// Build a `DraftSpec` PAR sheet directly from a resolved snapshot without a Generation run.
    pub fn from_snapshot(
        snapshot: &ResolvedSnapshot,
        title: Option<&str>,
        cap: Option<Amount>,
        enumeration_limit: u64,
        options: ParSheetOptions,
    ) -> Result<Self, ParSheetError> {
        if cap == Some(Amount(0)) {
            return Err(ParSheetError::InvalidCap);
        }
        if enumeration_limit == 0 {
            return Err(ParSheetError::InvalidEnumerationLimit);
        }
        let capabilities = required_event_capabilities(snapshot)
            .map_err(|err| ParSheetError::UnsupportedEvaluator(err.to_string()))?;
        let geometry = modes::extract_geometry(snapshot, options.include_reel_strips);
        let natural = analysis::compute_natural_distribution(
            snapshot,
            cap,
            enumeration_limit,
            options.include_payout_ledger,
        )?;
        let wager_mode = snapshot.wager_mode().cloned();
        let wager = wager_mode.as_ref().map(WagerMode::cost);
        let wager_multiple = wager.map(|w| format_wager_multiple(u128::from(w.0)));
        let metadata = ParSheetMetadata {
            title: resolve_title(snapshot, title),
            definition_id: snapshot.snapshot().definition.id.clone(),
            base_mode_id: snapshot.snapshot().definition.mode_id.clone(),
            provenance: None,
            math_hash: snapshot.math_hash().to_owned(),
            plan_hash: None,
            run_hash: None,
            distribution_hash: None,
            target_hash: snapshot.target_hash().map(str::to_owned),
            evaluator_version: snapshot.snapshot().evaluator_version,
            stream_version: snapshot.stream_version(),
            required_event_capabilities: capabilities,
            dimensions: geometry.dimensions,
            layout: geometry.layout,
            maximum_return_policy: snapshot.maximum_return_policy(),
            cap,
            cap_multiple: cap.map(|c| format_wager_multiple(u128::from(c.0))),
            wager,
            wager_multiple,
            wager_mode,
        };
        Ok(Self {
            schema_version: PAR_SHEET_SCHEMA_VERSION,
            scope: ParSheetScope::DraftSpec,
            options,
            metadata,
            modes: geometry.modes,
            features: geometry.features,
            natural,
            planned: None,
            final_pool: None,
            breakdown: None,
            verification: None,
            visuals: None,
        })
    }

    /// Build a run-backed PAR sheet (`VerifiedRun` or `DevelopmentRun`) from a `Generation` run
    /// and its `Discovery` state.
    pub fn from_run(
        snapshot: &ResolvedSnapshot,
        run: &Generation<'_>,
        discovery: &Discovery,
        title: Option<&str>,
        provenance: Option<ParSheetProvenance>,
        options: ParSheetOptions,
    ) -> Result<Self, ParSheetError> {
        if snapshot.math_hash() != run.allocation().identity().math_hash() {
            return Err(ParSheetError::StaleIdentity);
        }
        let capabilities = required_event_capabilities(snapshot)
            .map_err(|err| ParSheetError::UnsupportedEvaluator(err.to_string()))?;
        let cap = run.allocation().identity().cap();
        let geometry = modes::extract_geometry(snapshot, options.include_reel_strips);
        let pool = run.build_pool(discovery)?;
        let breakdown_raw = run.breakdown(discovery, None)?;
        let distribution_hash = run.distribution_hash()?;
        let natural = analysis::compute_natural_distribution(
            snapshot,
            Some(cap),
            run.settings().enumeration_limit,
            options.include_payout_ledger,
        )?;
        let run_wager = snapshot.wager();
        let planned =
            analysis::summarize_planned(run.allocation(), run_wager, options.include_payout_ledger);
        let final_pool =
            analysis::summarize_final_pool(&pool, cap, run_wager, options.include_payout_ledger);
        let breakdown = analysis::summarize_breakdown(
            &snapshot.snapshot().definition.mode_id,
            &geometry.features,
            &breakdown_raw,
        );
        let verification = analysis::summarize_verification(
            snapshot,
            &pool,
            discovery.scanned_ranges(),
            run.settings(),
            !run.pattern_pins().is_empty(),
            !run.diversity_fits().is_empty(),
        );
        let scope = match verification.eligibility {
            VerificationEligibility::Verified => ParSheetScope::VerifiedRun,
            VerificationEligibility::Development | VerificationEligibility::Blocked => {
                ParSheetScope::DevelopmentRun
            }
        };
        let wager_mode = snapshot.wager_mode().cloned();
        let wager = wager_mode.as_ref().map(WagerMode::cost);
        let wager_multiple = wager.map(|w| format_wager_multiple(u128::from(w.0)));
        let metadata = ParSheetMetadata {
            title: resolve_title(snapshot, title),
            definition_id: snapshot.snapshot().definition.id.clone(),
            base_mode_id: snapshot.snapshot().definition.mode_id.clone(),
            provenance,
            math_hash: snapshot.math_hash().to_owned(),
            plan_hash: Some(run.plan_hash().to_owned()),
            run_hash: Some(run.run_hash().to_owned()),
            distribution_hash,
            target_hash: snapshot.target_hash().map(str::to_owned),
            evaluator_version: snapshot.snapshot().evaluator_version,
            stream_version: snapshot.stream_version(),
            required_event_capabilities: capabilities,
            dimensions: geometry.dimensions,
            layout: geometry.layout,
            maximum_return_policy: snapshot.maximum_return_policy(),
            cap: Some(cap),
            cap_multiple: Some(format_wager_multiple(u128::from(cap.0))),
            wager,
            wager_multiple,
            wager_mode,
        };
        Ok(Self {
            schema_version: PAR_SHEET_SCHEMA_VERSION,
            scope,
            options,
            metadata,
            modes: geometry.modes,
            features: geometry.features,
            natural,
            planned: Some(planned),
            final_pool: Some(final_pool),
            breakdown: Some(breakdown),
            verification: Some(verification),
            visuals: None,
        })
    }

    /// Reconstruct `Generation` + `Discovery` from a verified reopened [`RunPackage`] and
    /// delegate to [`ParSheet::from_run`] for full API/CLI parity. Adds the package's
    /// visual kit when `options.include_visual_kit` is set.
    pub fn from_run_package(
        package: &RunPackage,
        title: Option<&str>,
        options: ParSheetOptions,
    ) -> Result<Self, ParSheetError> {
        let run = Generation::from_allocation(
            &package.snapshot,
            package.allocation.clone(),
            package.settings,
        )?
        .with_pattern_pins(package.pattern_pins.clone())
        .with_diversity_fits(package.diversity_fits.clone());
        let discovery = run.restore(&package.checkpoint)?;
        let provenance = ParSheetProvenance::from(&package.origin);
        let sheet = Self::from_run(
            &package.snapshot,
            &run,
            &discovery,
            title,
            Some(provenance),
            options,
        )?;
        Ok(match &package.visual_kit {
            Some(kit) if options.include_visual_kit => {
                sheet.with_visuals(kit.to_par_sheet_visuals())
            }
            _ => sheet,
        })
    }

    /// Attach theme and symbol artwork. Every other section stays the same.
    #[must_use]
    pub fn with_visuals(mut self, visuals: ParSheetVisuals) -> Self {
        self.options.include_visual_kit = true;
        self.visuals = Some(visuals);
        self
    }
}
