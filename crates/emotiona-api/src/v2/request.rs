use std::num::NonZeroU64;

use axum::http::StatusCode;
use emotiona_core::{
    Volatility,
    swaps::Swap,
    symbols::{
        Direction, Model, PayoutKey, Quota, Quotas, Rules, RunError, RunSpec, Symbol, Tier,
        ValidatedModel,
    },
};
use serde::de::DeserializeOwned;
use serde_json::value::RawValue;

use crate::{
    ApiError,
    request::{Fields, json_body},
};

use super::VERSIONS;

pub(super) fn inspection_bounds(model: &ValidatedModel, spec: &RunSpec) -> Result<(), ApiError> {
    // Detail needs structural validation, independent of the forecast or fit.
    for (value, maximum, path) in [
        (spec.rtp_micros, 15_000_000_000, "/rtpMicros"),
        (u64::from(spec.hit_micros), 100_000_000, "/hitMicros"),
    ] {
        if value > maximum {
            return Err(super::run_error(RunError::InvalidTarget { path, maximum }));
        }
    }
    let counts = match &spec.quotas {
        Quotas::Fitted => return Ok(()),
        Quotas::Explicit(counts) | Quotas::Frozen { counts, .. } => counts,
    };
    if !counts.windows(2).all(|pair| pair[0].key < pair[1].key)
        || counts
            .iter()
            .any(|quota| model.raw_award(quota.key).is_none())
    {
        return Err(super::run_error(RunError::InvalidQuotas));
    }
    let actual = counts.iter().map(|quota| u64::from(quota.count)).sum();
    if actual != u64::from(spec.pool_size) {
        return Err(super::run_error(RunError::InvalidQuotaTotal {
            expected: spec.pool_size,
            actual,
        }));
    }
    Ok(())
}

pub(super) fn forecast(body: &[u8]) -> Result<Model, ApiError> {
    let mut fields = document(body)?;
    let model = model(fields.take("model")?)?;
    fields.finish()?;
    Ok(model)
}

pub(super) fn generation(body: &[u8]) -> Result<(Model, RunSpec), ApiError> {
    let mut fields = document(body)?;
    let model = model(fields.take("model")?)?;
    let seed = property(&mut fields, "seed")?;
    let budget = property(&mut fields, "budget")?;
    let pool_size = property(&mut fields, "poolSize")?;
    let rtp_micros = property(&mut fields, "rtpMicros")?;
    let hit_micros = property(&mut fields, "hitMicros")?;
    let volatility = match property::<String>(&mut fields, "volatility")?.as_str() {
        "low" => Volatility::Low,
        "medium" => Volatility::Medium,
        "high" => Volatility::High,
        _ => return Err(invalid("/volatility")),
    };
    let mut quotas = quotas(fields.take("quotas")?)?;
    if let Some(basis) = fields.take_optional("fitBasis") {
        quotas = frozen_quotas(basis, &model, quotas)?;
    }
    fields.finish()?;
    Ok((
        model,
        RunSpec {
            seed,
            budget,
            pool_size,
            rtp_micros,
            hit_micros,
            volatility,
            quotas,
        },
    ))
}

fn invalid(path: &str) -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "invalid_run_spec",
        "Correct the indicated field to match the v2 symbol specification.",
        Some(path),
    )
}

fn document(body: &[u8]) -> Result<Fields<'_, 'static>, ApiError> {
    let mut fields = envelope(body)?;
    versions(fields.take("versions")?, "/versions")?;
    Ok(fields)
}

pub(super) fn versions(raw: &RawValue, path: &str) -> Result<(), ApiError> {
    let mut versions = Fields::new(raw, path)?;
    let mut supported = true;
    for (key, expected) in VERSIONS.fields() {
        let token = versions.take(key)?.get();
        let digits = token.strip_prefix('-').unwrap_or(token);
        if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(invalid(&versions.pointer(key)));
        }
        supported &= token.parse::<u8>().ok() == Some(expected);
    }
    versions.finish()?;
    if !supported {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "unsupported_api_version",
            "Submit versions api 2, engine 2, estimator 1 and fitter 1.",
            Some(path),
        ));
    }
    Ok(())
}

pub(super) fn envelope(body: &[u8]) -> Result<Fields<'_, 'static>, ApiError> {
    let raw = json_body(body).map_err(|mut error| {
        error.body.path = Some(String::new());
        error
    })?;
    Fields::new(raw, "")
}

pub(super) fn swaps(raw: &RawValue, path: &str) -> Result<Vec<Swap>, ApiError> {
    let swaps = items(raw, path, |raw, path| {
        let mut fields = Fields::new(raw, path)?;
        let retained_seed = property(&mut fields, "retainedSeed")?;
        let replacement_seed = property(&mut fields, "replacementSeed")?;
        fields.finish()?;
        Ok(Swap {
            retained_seed,
            replacement_seed,
        })
    })?;
    if swaps.len() > 1000 {
        return Err(invalid(path));
    }
    Ok(swaps)
}

fn model(raw: &RawValue) -> Result<Model, ApiError> {
    let mut fields = Fields::new(raw, "/model")?;
    let columns = property(&mut fields, "columns")?;
    let rows = property(&mut fields, "rows")?;
    let symbols = items(fields.take("symbols")?, "/model/symbols", symbol)?;
    let rules = rules(fields.take("rules")?)?;
    // The shared exchange points to the model for an unknown model property.
    fields.finish().map_err(|_| invalid("/model"))?;
    Ok(Model {
        columns,
        rows,
        symbols,
        rules,
    })
}

fn symbol(raw: &RawValue, path: &str) -> Result<Symbol, ApiError> {
    let mut fields = Fields::new(raw, path)?;
    let id = property(&mut fields, "id")?;
    let name = property(&mut fields, "name")?;
    let art = property(&mut fields, "art")?;
    let weight = property(&mut fields, "weight")?;
    let tiers = items(
        fields.take("tiers")?,
        &fields.pointer("tiers"),
        |raw, path| {
            let mut fields = Fields::new(raw, path)?;
            let count = property(&mut fields, "count")?;
            let award = property(&mut fields, "award")?;
            fields.finish()?;
            Ok(Tier { count, award })
        },
    )?;
    fields.finish()?;
    Ok(Symbol {
        id,
        name,
        art,
        weight,
        tiers,
    })
}

fn rules(raw: &RawValue) -> Result<Rules, ApiError> {
    let mut fields = Fields::new(raw, "/model/rules")?;
    let rules = match property::<String>(&mut fields, "mode")?.as_str() {
        "any" => Rules::Any,
        "lines" => {
            let direction = match property::<String>(&mut fields, "direction")?.as_str() {
                "left" => Direction::Left,
                "right" => Direction::Right,
                "both" => Direction::Both,
                _ => return Err(invalid("/model/rules/direction")),
            };
            let paths = items(fields.take("paths")?, "/model/rules/paths", |raw, path| {
                items(raw, path, decode)
            })?;
            Rules::Lines { direction, paths }
        }
        _ => return Err(invalid("/model/rules/mode")),
    };
    fields.finish()?;
    Ok(rules)
}

fn quotas(raw: &RawValue) -> Result<Quotas, ApiError> {
    let mut fields = Fields::new(raw, "/quotas")?;
    let quotas = match property::<String>(&mut fields, "mode")?.as_str() {
        "fitted" => Quotas::Fitted,
        "explicit" => Quotas::Explicit(counts(fields.take("counts")?, "/quotas/counts")?),
        _ => return Err(invalid("/quotas/mode")),
    };
    fields.finish()?;
    Ok(quotas)
}

fn counts(raw: &RawValue, path: &str) -> Result<Vec<Quota>, ApiError> {
    let counts = items(raw, path, |raw, path| {
        let mut fields = Fields::new(raw, path)?;
        let text: String = property(&mut fields, "key")?;
        let key = payout_key(&text).ok_or_else(|| invalid(&fields.pointer("key")))?;
        let count = property(&mut fields, "count")?;
        if count > emotiona_core::symbols::MAX_POOL {
            return Err(invalid(&fields.pointer("count")));
        }
        fields.finish()?;
        Ok(Quota { key, count })
    })?;
    if !(1..=1024).contains(&counts.len()) {
        return Err(ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_quotas",
            "Supply 1 to 1,024 keyed counts.",
            Some(path),
        ));
    }
    Ok(counts)
}

fn payout_key(text: &str) -> Option<PayoutKey> {
    let (num, den) = text.split_once('/')?;
    let key = PayoutKey::new(num.parse().ok()?, den.parse::<NonZeroU64>().ok()?);
    (key.to_string() == text).then_some(key)
}

fn frozen_quotas(raw: &RawValue, model: &Model, quotas: Quotas) -> Result<Quotas, ApiError> {
    let invalid_basis = |path: &str| {
        ApiError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_fit_basis",
            "Supply the original weights in symbol ID order and their resolved counts in explicit quotas.",
            Some(path),
        )
    };
    let Quotas::Explicit(explicit) = quotas else {
        return Err(invalid_basis("/fitBasis"));
    };
    let mut basis = Fields::new(raw, "/fitBasis")?;
    let weights = items(basis.take("weights")?, "/fitBasis/weights", |raw, path| {
        let mut fields = Fields::new(raw, path)?;
        let id: String = property(&mut fields, "id")?;
        let weight: u32 = property(&mut fields, "weight")?;
        if !(1..=10_000).contains(&weight) {
            return Err(invalid_basis(&fields.pointer("weight")));
        }
        fields.finish()?;
        Ok((id, weight))
    })?;
    let mut ids = model
        .symbols
        .iter()
        .map(|symbol| &symbol.id)
        .collect::<Vec<_>>();
    ids.sort_unstable();
    if !ids.into_iter().eq(weights.iter().map(|(id, _)| id)) {
        return Err(invalid_basis("/fitBasis/weights"));
    }
    let original = counts(basis.take("quotas")?, "/fitBasis/quotas")?;
    basis.finish()?;
    if explicit != original {
        return Err(invalid_basis("/fitBasis/quotas"));
    }
    Ok(Quotas::Frozen {
        weights: weights.into_iter().map(|(_, weight)| weight).collect(),
        counts: explicit,
    })
}

pub(super) fn property<T: DeserializeOwned>(
    fields: &mut Fields<'_, '_>,
    key: &str,
) -> Result<T, ApiError> {
    decode(fields.take(key)?, &fields.pointer(key))
}

fn decode<T: DeserializeOwned>(raw: &RawValue, path: &str) -> Result<T, ApiError> {
    serde_json::from_str(raw.get()).map_err(|_| invalid(path))
}

fn items<T>(
    raw: &RawValue,
    path: &str,
    parse: impl Fn(&RawValue, &str) -> Result<T, ApiError>,
) -> Result<Vec<T>, ApiError> {
    let values: Vec<&RawValue> = serde_json::from_str(raw.get()).map_err(|_| invalid(path))?;
    values
        .into_iter()
        .enumerate()
        .map(|(index, item)| parse(item, &format!("{path}/{index}")))
        .collect()
}
