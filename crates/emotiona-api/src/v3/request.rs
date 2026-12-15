use std::{fmt, marker::PhantomData, num::NonZeroU64};

use emotiona_core::{
    Volatility,
    reels::{
        API_VERSION, Direction, ENGINE_VERSION, ESTIMATOR_REVISION, FITTER_REVISION, FitBasis,
        Model, PayoutKey, Quota, QuotaMode, Quotas, Rules, RunSpec, Symbol, Tier, ValidatedModel,
    },
    swaps::Swap,
};
use serde::{
    Deserialize, Deserializer,
    de::{DeserializeOwned, DeserializeSeed, Error as _, SeqAccess, Visitor},
};
use serde_json::value::RawValue;

use super::{model_error, problem};
use crate::{ApiError, request::Fields};

pub(super) const VERSIONS: [(&str, u8); 4] = [
    ("api", API_VERSION),
    ("engine", ENGINE_VERSION),
    ("estimator", ESTIMATOR_REVISION),
    ("fitter", FITTER_REVISION),
];

pub(super) fn envelope(body: &[u8]) -> Result<Fields<'_, 'static>, ApiError> {
    Fields::bounded(super::root(body)?, "", 16)
}

pub(super) fn versions(
    raw: Option<&RawValue>,
    path: &str,
    code: &'static str,
) -> Result<(), ApiError> {
    let unsupported = || {
        problem(
            code,
            "Submit versions api 3, engine 3, estimator 1 and fitter 1.",
            path,
        )
    };
    let mut fields =
        Fields::bounded(raw.ok_or_else(unsupported)?, path, 4).map_err(|_| unsupported())?;
    for (key, version) in VERSIONS {
        if fields
            .take_optional(key)
            .and_then(|raw| raw.get().parse::<u8>().ok())
            != Some(version)
        {
            return Err(unsupported());
        }
    }
    fields.finish().map_err(|_| unsupported())
}

pub(super) fn forecast(body: &[u8]) -> Result<ValidatedModel, ApiError> {
    let mut fields = envelope(body)?;
    versions(
        fields.take_optional("versions"),
        "/versions",
        "unsupported_api_version",
    )?;
    let model = model(fields.take("model")?)?;
    fields.finish()?;
    Ok(model)
}

pub(super) fn spec(
    raw: &RawValue,
    version_code: &'static str,
) -> Result<(ValidatedModel, RunSpec), ApiError> {
    let mut fields = Fields::bounded(raw, "", 10)?;
    versions(fields.take_optional("versions"), "/versions", version_code)?;
    let model = model(fields.take("model")?)?;
    let mut quota_fields = Fields::bounded(fields.take("quotas")?, "/quotas", 3)?;
    let quotas = match property::<String>(&mut quota_fields, "mode")?.as_str() {
        "fitted" => Quotas::Fitted,
        "explicit" => Quotas::Explicit(counts(quota_fields.take("counts")?, "/quotas/counts")?),
        _ => return Err(invalid("/quotas/mode")),
    };
    quota_fields.finish()?;
    let fit_basis = fields
        .take_optional("fitBasis")
        .map(|raw| fit_basis(raw, &quotas))
        .transpose()?;
    let volatility = match property::<String>(&mut fields, "volatility")?.as_str() {
        "low" => Volatility::Low,
        "medium" => Volatility::Medium,
        "high" => Volatility::High,
        _ => return Err(invalid("/volatility")),
    };
    let spec = RunSpec {
        seed: property(&mut fields, "seed")?,
        budget: property(&mut fields, "budget")?,
        pool_size: property(&mut fields, "poolSize")?,
        rtp_micros: property(&mut fields, "rtpMicros")?,
        hit_micros: property(&mut fields, "hitMicros")?,
        volatility,
        quotas,
        fit_basis,
    };
    fields.finish()?;
    Ok((model, spec))
}

pub(super) fn checked_spec(raw: &RawValue) -> Result<(ValidatedModel, RunSpec), ApiError> {
    spec(raw, "unsupported_api_version").map_err(ApiError::under_spec)
}

fn model(raw: &RawValue) -> Result<ValidatedModel, ApiError> {
    let invalid_model = |mut error: ApiError| {
        if error.body.code == "invalid_run_spec" {
            error.body.code = "invalid_model";
            error.body.message = "Correct the indicated model field.".into();
        }
        error
    };
    let model = (|| {
        let mut fields = Fields::bounded(raw, "/model", 6)?;
        let model = Model {
            columns: property(&mut fields, "columns")?,
            rows: property(&mut fields, "rows")?,
            symbols: items(fields.take("symbols")?, "/model/symbols", 16, symbol)?,
            rules: rules(fields.take("rules")?)?,
            strips: strips(fields.take("strips")?, "/model/strips")?,
        };
        fields.finish().map_err(|_| invalid("/model"))?;
        Ok(model)
    })()
    .map_err(invalid_model)?;
    ValidatedModel::new(model).map_err(model_error)
}

fn symbol(raw: &RawValue, path: &str) -> Result<Symbol, ApiError> {
    let mut fields = Fields::bounded(raw, path, 5)?;
    let symbol = Symbol {
        id: property(&mut fields, "id")?,
        name: property(&mut fields, "name")?,
        art: property(&mut fields, "art")?,
        tiers: items(
            fields.take("tiers")?,
            &fields.pointer("tiers"),
            38,
            |raw, path| {
                let mut fields = Fields::bounded(raw, path, 3)?;
                let tier = Tier {
                    count: property(&mut fields, "count")?,
                    award: property(&mut fields, "award")?,
                };
                fields.finish()?;
                Ok(tier)
            },
        )?,
    };
    fields.finish()?;
    Ok(symbol)
}

fn strips(raw: &RawValue, path: &str) -> Result<Vec<Vec<u8>>, ApiError> {
    items(raw, path, 8, |raw, path| items(raw, path, 256, decode))
}

fn rules(raw: &RawValue) -> Result<Rules, ApiError> {
    let mut fields = Fields::bounded(raw, "/model/rules", 4)?;
    let rules = match property::<String>(&mut fields, "mode")?.as_str() {
        "any" => Rules::Any,
        "lines" => Rules::Lines {
            direction: match property::<String>(&mut fields, "direction")?.as_str() {
                "left" => Direction::Left,
                "right" => Direction::Right,
                "both" => Direction::Both,
                _ => return Err(invalid("/model/rules/direction")),
            },
            paths: items(
                fields.take("paths")?,
                "/model/rules/paths",
                64,
                |raw, path| items(raw, path, 8, decode),
            )?,
        },
        _ => return Err(invalid("/model/rules/mode")),
    };
    fields.finish()?;
    Ok(rules)
}

fn counts(raw: &RawValue, path: &str) -> Result<Vec<Quota>, ApiError> {
    let invalid_counts = || {
        problem(
            "invalid_quotas",
            "Supply ascending reduced return keys and valid counts.",
            path,
        )
    };
    let counts = items(raw, path, 1024, |raw, item_path| {
        let mut fields = Fields::bounded(raw, item_path, 3)?;
        let text: String = property(&mut fields, "key")?;
        let key = payout_key(&text).ok_or_else(invalid_counts)?;
        let count = property(&mut fields, "count")?;
        fields.finish()?;
        if count > emotiona_core::symbols::MAX_POOL {
            return Err(invalid_counts());
        }
        Ok(Quota { key, count })
    })?;
    if counts.is_empty() {
        return Err(invalid_counts());
    }
    Ok(counts)
}

fn payout_key(text: &str) -> Option<PayoutKey> {
    let (num, den) = text.split_once('/')?;
    if num.len() > 20 || den.len() > 20 {
        return None;
    }
    let key = PayoutKey::new(num.parse().ok()?, den.parse::<NonZeroU64>().ok()?);
    (key.to_string() == text).then_some(key)
}

fn fit_basis(raw: &RawValue, quotas: &Quotas) -> Result<FitBasis, ApiError> {
    let invalid_basis = |path| {
        problem(
            "invalid_fit_basis",
            "Supply the original strips, quota mode and complete resolved counts.",
            path,
        )
    };
    if !matches!(quotas, Quotas::Explicit(_)) {
        return Err(invalid_basis("/fitBasis"));
    }
    let mut fields = Fields::bounded(raw, "/fitBasis", 4)?;
    let basis = FitBasis {
        strips: strips(fields.take("strips")?, "/fitBasis/strips")?,
        quota_mode: match property::<String>(&mut fields, "quotaMode")?.as_str() {
            "fitted" => QuotaMode::Fitted,
            "explicit" => QuotaMode::Explicit,
            _ => return Err(invalid_basis("/fitBasis/quotaMode")),
        },
        quotas: counts(fields.take("quotas")?, "/fitBasis/quotas")?,
    };
    fields.finish()?;
    Ok(basis)
}

pub(super) fn swaps(raw: &RawValue) -> Result<Vec<Swap>, ApiError> {
    items(
        raw,
        "/swaps",
        emotiona_core::reels::MAX_EDITS,
        |raw, path| {
            let mut fields = Fields::bounded(raw, path, 3)?;
            let pair = Swap {
                retained_seed: property(&mut fields, "retainedSeed")?,
                replacement_seed: property(&mut fields, "replacementSeed")?,
            };
            fields.finish()?;
            Ok(pair)
        },
    )
}

pub(super) fn fingerprint(fields: &mut Fields<'_, '_>) -> Result<Option<String>, ApiError> {
    let name = "runFingerprint";
    let path = fields.pointer(name);
    fields
        .take_optional(name)
        .map(|raw| {
            let value: String = decode(raw, &path)?;
            if value.len() == 64
                && value
                    .bytes()
                    .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
            {
                Ok(value)
            } else {
                Err(invalid(&path))
            }
        })
        .transpose()
}

pub(super) fn property<T: DeserializeOwned>(
    fields: &mut Fields<'_, '_>,
    key: &str,
) -> Result<T, ApiError> {
    decode(fields.take(key)?, &fields.pointer(key))
}

pub(super) fn decode<T: DeserializeOwned>(raw: &RawValue, path: &str) -> Result<T, ApiError> {
    serde_json::from_str(raw.get()).map_err(|_| invalid(path))
}

fn invalid(path: &str) -> ApiError {
    problem(
        "invalid_run_spec",
        "Correct the indicated field to match the v3 reel specification.",
        path,
    )
}

fn items<T>(
    raw: &RawValue,
    path: &str,
    limit: usize,
    parse: impl Fn(&RawValue, &str) -> Result<T, ApiError>,
) -> Result<Vec<T>, ApiError> {
    array(raw, limit)
        .map_err(|_| invalid(path))?
        .into_iter()
        .enumerate()
        .map(|(index, item)| parse(item, &format!("{path}/{index}")))
        .collect()
}

pub(super) fn array<'a, T: Deserialize<'a>>(
    raw: &'a RawValue,
    limit: usize,
) -> Result<Vec<T>, serde_json::Error> {
    struct BoundedArray<T>(usize, PhantomData<T>);

    impl<'de, T: Deserialize<'de>> Visitor<'de> for BoundedArray<T> {
        type Value = Vec<T>;

        fn expecting(&self, output: &mut fmt::Formatter<'_>) -> fmt::Result {
            write!(output, "an array of at most {} elements", self.0)
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
            struct RejectExtra;
            impl<'de> DeserializeSeed<'de> for RejectExtra {
                type Value = ();

                fn deserialize<D: Deserializer<'de>>(self, _: D) -> Result<(), D::Error> {
                    Err(D::Error::custom("too many array elements"))
                }
            }

            let mut items = Vec::new();
            while items.len() < self.0 {
                match seq.next_element()? {
                    Some(item) => items.push(item),
                    None => return Ok(items),
                }
            }
            seq.next_element_seed(RejectExtra)?;
            Ok(items)
        }
    }

    serde_json::Deserializer::from_str(raw.get()).deserialize_seq(BoundedArray(limit, PhantomData))
}
