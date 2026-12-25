//! Ordered circular reel strips, exact and estimated forecasts, and v3 runs.

mod admission;
mod forecast;
mod identity;
mod marginal;
mod model;
mod planning;
mod run;
mod search;
mod stream;
mod wire;

pub use crate::symbols::{
    Award, Checks, Direction, Edge, ForecastEntry, ForecastMethod, Fraction, Metrics, PayoutKey,
    Quota, Rules, SignedFraction, Support, Tier, Win, WinningRule,
};
pub use admission::{Admission, Algorithm, admit_comparison};
pub use forecast::{
    ESTIMATOR_REVISION, FORECAST_SAMPLES, Forecast, SEARCH_TRIAL_SAMPLES, TrialStops,
    UnreachableTier,
};
pub use identity::{API_VERSION, BUNDLE_VERSION, ENGINE_VERSION, FITTER_REVISION};
pub use model::{Detail, Error, Model, Symbol, ValidatedModel};
pub use planning::{
    FitBasis, Plan, QuotaMode, Quotas, RunError, RunSpec, Supply, SupplyEntry, supply,
};
pub use run::{MAX_EDITS, Run, SwapError, edited_order};
pub use search::{ArrangementSearch, ArrangementSwap, SearchStep, SearchTrial};
pub use stream::{Domain, SAMPLE_SEED, STREAM_REVISION, sample_index};

pub use wire::{ByteLimit, WireDocument};

#[cfg(test)]
mod tests;
