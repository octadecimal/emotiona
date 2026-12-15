//! Validated v2 symbol evaluation, deterministic grids, and payout forecasts.

mod evaluate;
mod forecast;
mod model;
mod stream;

pub use evaluate::{Award, Detail, Edge, Win, WinningRule};
pub use forecast::{
    ESTIMATOR_REVISION, FORECAST_SAMPLES, Forecast, ForecastEntry, ForecastMethod, Fraction,
    SEARCH_TRIAL_SAMPLES, Support,
};
pub use model::{
    Admission, Direction, Error, ExactMethod, MAX_BUDGET, MAX_POOL, Model, PayoutKey, Rules,
    Symbol, Tier, ValidatedModel,
};
pub use stream::STREAM_REVISION;

#[cfg(test)]
mod tests;
