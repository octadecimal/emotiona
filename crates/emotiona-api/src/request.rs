use crate::ApiError;
use emotiona_core::swaps::Swap;
use emotiona_core::{BUCKETS, Quotas, RunSpec, Volatility};
use serde_json::value::RawValue;
use std::collections::{BTreeMap, BTreeSet};

const MAX_COUNT: u32 = 500_000;

pub(super) fn valid_game_id(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            14 => byte == b'4',
            19 => matches!(byte, b'8' | b'9' | b'a' | b'b'),
            _ => matches!(byte, b'0'..=b'9' | b'a'..=b'f'),
        })
}

pub(super) fn valid_title(title: &str) -> bool {
    // Match the browser's String.trim whitespace and UTF-16 length rules.
    !title
        .trim_matches(|value: char| {
            value == '\u{feff}' || (value.is_whitespace() && value != '\u{85}')
        })
        .is_empty()
        && title.encode_utf16().count() <= 512
}

pub(crate) struct EditedSpec {
    pub(crate) spec: RunSpec,
    pub(crate) swaps: Vec<Swap>,
}

pub(crate) fn decode(body: &[u8]) -> Result<RunSpec, ApiError> {
    run_spec(json_body(body)?)
}

pub(crate) fn decode_swaps(body: &[u8]) -> Result<(RunSpec, Vec<Swap>), ApiError> {
    let mut fields = Fields::new(json_body(body)?, "")?;
    let spec = run_spec(fields.take("spec")?).map_err(ApiError::under_spec)?;
    let pairs = fields.take("swaps")?;
    fields.finish()?;
    Ok((spec, swaps(pairs, usize::MAX)?))
}

pub(crate) fn decode_compare(body: &[u8]) -> Result<(EditedSpec, EditedSpec), ApiError> {
    let mut fields = Fields::new(json_body(body)?, "")?;
    let mut active = Fields::new(fields.take("active")?, "/active")?;
    let mut baseline = Fields::new(fields.take("baseline")?, "/baseline")?;
    fields.finish()?;
    if game_id(&mut active)? != game_id(&mut baseline)? {
        return Err(ApiError::mismatched_game_ids());
    }
    Ok((compare_run(active)?, compare_run(baseline)?))
}

pub(super) fn game_id(fields: &mut Fields<'_, '_>) -> Result<String, ApiError> {
    let id = serde_json::from_str::<String>(fields.take("gameId")?.get())
        .map_err(|_| ApiError::invalid_spec(fields.pointer("gameId")))?;
    if !valid_game_id(&id) {
        return Err(ApiError::invalid_spec(fields.pointer("gameId")));
    }
    Ok(id)
}

fn compare_run(mut fields: Fields<'_, '_>) -> Result<EditedSpec, ApiError> {
    let spec_path = fields.pointer("spec");
    let spec = run_spec(fields.take("spec")?).map_err(|error| error.under(&spec_path))?;
    let swaps_path = fields.pointer("swaps");
    let pairs: Vec<&RawValue> = serde_json::from_str(fields.take("swaps")?.get())
        .map_err(|_| ApiError::invalid_spec(&swaps_path))?;
    fields.finish()?;
    let swaps = pairs
        .into_iter()
        .enumerate()
        .map(|(index, pair)| {
            let path = format!("{swaps_path}/{index}");
            let [retained, replacement]: [&RawValue; 2] =
                serde_json::from_str(pair.get()).map_err(|_| ApiError::invalid_spec(&path))?;
            Ok(Swap {
                retained_seed: integer(retained, u32::MAX, &format!("{path}/0"))?,
                replacement_seed: integer(replacement, u32::MAX, &format!("{path}/1"))?,
            })
        })
        .collect::<Result<_, ApiError>>()?;
    Ok(EditedSpec { spec, swaps })
}

pub(super) fn swaps(raw: &RawValue, limit: usize) -> Result<Vec<Swap>, ApiError> {
    let pairs: Vec<&RawValue> =
        serde_json::from_str(raw.get()).map_err(|_| ApiError::invalid_spec("/swaps"))?;
    if pairs.len() > limit {
        return Err(ApiError::invalid_spec("/swaps"));
    }
    pairs
        .into_iter()
        .enumerate()
        .map(|(index, pair)| {
            let path = format!("/swaps/{index}");
            let mut fields = Fields::new(pair, &path)?;
            let retained_seed = integer(
                fields.take("retainedSeed")?,
                u32::MAX,
                &fields.pointer("retainedSeed"),
            )?;
            let replacement_seed = integer(
                fields.take("replacementSeed")?,
                u32::MAX,
                &fields.pointer("replacementSeed"),
            )?;
            fields.finish()?;
            Ok(Swap {
                retained_seed,
                replacement_seed,
            })
        })
        .collect()
}

pub(super) fn json_body(body: &[u8]) -> Result<&RawValue, ApiError> {
    let text = std::str::from_utf8(body).map_err(|_| ApiError::malformed_json())?;
    let raw: &RawValue = serde_json::from_str(text).map_err(|_| ApiError::malformed_json())?;
    validate_unique_keys(raw.get()).ok_or_else(ApiError::malformed_json)?;
    Ok(raw)
}

pub(super) fn run_spec(raw: &RawValue) -> Result<RunSpec, ApiError> {
    let mut fields = Fields::new(raw, "")?;
    let seed = integer(fields.take("seed")?, u32::MAX, "/seed")?;
    let budget = integer(fields.take("budget")?, MAX_COUNT, "/budget")?;
    let pool_size = integer(fields.take("poolSize")?, MAX_COUNT, "/poolSize")?;
    let rtp_percent = bounded_number(fields.take("rtpPercent")?, 15_000.0, "/rtpPercent")?;
    let hit_percent = bounded_number(fields.take("hitPercent")?, 100.0, "/hitPercent")?;
    let volatility =
        match serde_json::from_str::<String>(fields.take("volatility")?.get()).as_deref() {
            Ok("low") => Volatility::Low,
            Ok("medium") => Volatility::Medium,
            Ok("high") => Volatility::High,
            _ => return Err(ApiError::invalid_spec("/volatility")),
        };
    let quotas = quotas(fields.take("quotas")?)?;
    let thresholds = bucket_array(fields.take("thresholds")?, "/thresholds", number)?;
    fields.finish()?;

    Ok(RunSpec {
        seed,
        budget,
        pool_size,
        rtp_percent,
        hit_percent,
        volatility,
        quotas,
        thresholds,
    })
}

/// RawValue has already checked token syntax and nesting. Walk the string tokens
/// to validate their decoded contents and catch equivalent escaped object keys.
fn validate_unique_keys(text: &str) -> Option<()> {
    let bytes = text.as_bytes();
    let mut objects = Vec::new();
    let mut offset = 0;
    while let Some(&byte) = bytes.get(offset) {
        match byte {
            b'{' => objects.push(BTreeSet::new()),
            b'}' => {
                objects.pop()?;
            }
            b'"' => {
                let mut string =
                    serde_json::Deserializer::from_str(&text[offset..]).into_iter::<String>();
                let key = string.next()?.ok()?;
                offset += string.byte_offset();
                let next_token = bytes[offset..]
                    .iter()
                    .find(|byte| !byte.is_ascii_whitespace());
                if next_token == Some(&b':') && !objects.last_mut()?.insert(key) {
                    return None;
                }
                continue;
            }
            _ => {}
        }
        offset += 1;
    }
    Some(())
}

pub(super) struct Fields<'a, 'p> {
    values: BTreeMap<String, &'a RawValue>,
    path: &'p str,
}

impl<'a, 'p> Fields<'a, 'p> {
    pub(super) fn new(raw: &'a RawValue, path: &'p str) -> Result<Self, ApiError> {
        if !raw.get().starts_with('{') {
            return Err(ApiError::invalid_spec(path));
        }
        let values = serde_json::from_str(raw.get()).map_err(|_| ApiError::malformed_json())?;
        Ok(Self { values, path })
    }

    pub(super) fn bounded(
        raw: &'a RawValue,
        path: &'p str,
        limit: usize,
    ) -> Result<Self, ApiError> {
        use serde::{
            Deserializer as _,
            de::{Error as _, MapAccess, Visitor},
        };
        use std::fmt;

        struct BoundedFields(usize);

        impl<'de> Visitor<'de> for BoundedFields {
            type Value = BTreeMap<String, &'de RawValue>;

            fn expecting(&self, output: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(output, "an object with at most {} fields", self.0)
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut fields = BTreeMap::new();
                while let Some(key) = map.next_key()? {
                    if fields.len() == self.0 {
                        return Err(A::Error::custom("too many object fields"));
                    }
                    fields.insert(key, map.next_value()?);
                }
                Ok(fields)
            }
        }

        let values = serde_json::Deserializer::from_str(raw.get())
            .deserialize_map(BoundedFields(limit))
            .map_err(|_| ApiError::invalid_spec(path))?;
        Ok(Self { values, path })
    }

    pub(super) fn take(&mut self, key: &str) -> Result<&'a RawValue, ApiError> {
        self.take_optional(key)
            .ok_or_else(|| ApiError::invalid_spec(self.pointer(key)))
    }

    pub(super) fn take_optional(&mut self, key: &str) -> Option<&'a RawValue> {
        self.values.remove(key)
    }

    pub(super) fn finish(self) -> Result<(), ApiError> {
        match self.values.first_key_value() {
            Some((key, _)) => Err(ApiError::invalid_spec(self.pointer(key))),
            None => Ok(()),
        }
    }

    pub(super) fn pointer(&self, key: &str) -> String {
        format!(
            "{}/{}",
            self.path,
            key.replace('~', "~0").replace('/', "~1")
        )
    }
}

fn quotas(raw: &RawValue) -> Result<Quotas, ApiError> {
    let mut fields = Fields::new(raw, "/quotas")?;
    let mode = serde_json::from_str::<String>(fields.take("mode")?.get());
    let quotas = match mode.as_deref() {
        Ok("fitted") => Quotas::Fitted,
        Ok("fixed") => {
            let counts = bucket_array(fields.take("counts")?, "/quotas/counts", |value, path| {
                integer(value, MAX_COUNT, path)
            })?;
            Quotas::Fixed(counts)
        }
        _ => return Err(ApiError::invalid_spec("/quotas/mode")),
    };
    fields.finish()?;
    Ok(quotas)
}

fn bucket_array<T: Default + Copy>(
    raw: &RawValue,
    path: &str,
    convert: impl Fn(&RawValue, &str) -> Result<T, ApiError>,
) -> Result<[T; BUCKETS], ApiError> {
    let values: [&RawValue; BUCKETS] =
        serde_json::from_str(raw.get()).map_err(|_| ApiError::invalid_spec(path))?;
    let mut result = [T::default(); BUCKETS];
    for (index, (destination, value)) in result.iter_mut().zip(values).enumerate() {
        *destination = convert(value, &format!("{path}/{index}"))?;
    }
    Ok(result)
}

fn number(raw: &RawValue, path: &str) -> Result<f64, ApiError> {
    // Rust parses the original decimal directly to binary64. It also returns
    // infinity for a syntactically valid overflow, which field validation rejects.
    raw.get().parse().map_err(|_| ApiError::invalid_spec(path))
}

fn bounded_number(raw: &RawValue, max: f64, path: &str) -> Result<f64, ApiError> {
    let value = number(raw, path)?;
    if (0.0..=max).contains(&value) {
        Ok(value)
    } else {
        Err(ApiError::invalid_spec(path))
    }
}

pub(super) fn integer(raw: &RawValue, max: u32, path: &str) -> Result<u32, ApiError> {
    let value = bounded_number(raw, f64::from(max), path)?;
    let (coefficient, exponent) = raw.get().split_once(['e', 'E']).unwrap_or((raw.get(), "0"));
    let coefficient = coefficient.trim_start_matches('-');
    // Check the decimal before rounding, including fractions that would round
    // to an integer in binary64. A zero coefficient is independent of exponent.
    let Some(last_nonzero) = coefficient
        .bytes()
        .rposition(|digit| matches!(digit, b'1'..=b'9'))
    else {
        return Ok(0);
    };
    let decimal = coefficient.find('.').unwrap_or(coefficient.len());
    let minimum_exponent = last_nonzero as i32 - decimal as i32 + i32::from(last_nonzero < decimal);
    let exponent = exponent.parse::<i32>().unwrap_or_else(|_| {
        if exponent.starts_with('-') {
            i32::MIN
        } else {
            i32::MAX
        }
    });
    if exponent < minimum_exponent || value.fract() != 0.0 {
        return Err(ApiError::invalid_spec(path));
    }
    Ok(value as u32)
}
