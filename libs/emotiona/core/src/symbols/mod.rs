//! Validated v2 symbol forecasts, plans, and deterministic pool generation.

mod comparison;
pub(crate) mod edits;
pub(crate) mod evaluate;
mod fit;
pub(crate) mod forecast;
mod metrics;
pub(crate) mod model;
pub(crate) mod planning;
pub(crate) mod run;
mod search;
pub(crate) mod stream;

pub use comparison::{ComparisonPopulation, ComparisonRun, RunComparison, compare};
pub use edits::edited_order;
pub use evaluate::{Award, Detail, Edge, Win, WinningRule};
pub use forecast::{
    ESTIMATOR_REVISION, FORECAST_SAMPLES, Forecast, ForecastEntry, ForecastMethod, Fraction,
    SEARCH_TRIAL_SAMPLES, Support,
};
pub use metrics::Metrics;
pub use model::{
    Admission, Direction, Error, ExactMethod, MAX_BUDGET, MAX_POOL, Model, PayoutKey, Rules,
    Symbol, Tier, ValidatedModel,
};
pub use planning::{
    Checks, FITTER_REVISION, Plan, Quota, Quotas, RunError, RunSpec, SignedFraction, TargetIssue,
};
pub use run::Run;
pub use search::{Search, SearchEstimate, SearchStep, SearchTrial};
pub use stream::STREAM_REVISION;

#[cfg(test)]
mod tests;
