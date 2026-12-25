use std::fmt::{self, Write};

use sha2::{Digest, Sha256};

use crate::{Volatility, swaps::Swap};

use super::{
    Direction, FitBasis, Plan, Quota, QuotaMode, Quotas, Rules, Run, RunSpec, ValidatedModel,
};

pub const API_VERSION: u8 = 3;
pub const ENGINE_VERSION: u8 = 3;
pub const FITTER_REVISION: u8 = crate::symbols::FITTER_REVISION;
pub const BUNDLE_VERSION: u8 = 3;

impl ValidatedModel {
    pub fn forecast_fingerprint(&self) -> String {
        hash(b"emotiona-reel-forecast-v3\0", &self.forecast_bytes())
    }

    /// Fingerprint a generated run with its original inputs and validated edits.
    pub fn run_fingerprint(&self, spec: &RunSpec, run: &Run, swaps: &[Swap]) -> String {
        self.fingerprint(spec, &run.plan, swaps)
    }

    /// Fingerprint the original inputs and resolved plan without drawing the run.
    pub fn original_fingerprint(&self, spec: &RunSpec, plan: &Plan) -> String {
        self.fingerprint(spec, plan, &[])
    }

    fn fingerprint(&self, spec: &RunSpec, plan: &Plan, swaps: &[Swap]) -> String {
        hash(
            b"emotiona-reel-v3\0",
            &self.run_bytes(spec, &plan.quotas, swaps),
        )
    }

    pub(super) fn forecast_bytes(&self) -> String {
        let mut out = String::from("{\"model\":");
        self.write_math_model(&mut out);
        out.push_str(",\"versions\":");
        write_versions(&mut out);
        out.push('}');
        out
    }

    pub(super) fn run_bytes(&self, spec: &RunSpec, quotas: &[Quota], swaps: &[Swap]) -> String {
        let mut out = String::from("{\"quotas\":");
        write_array(&mut out, quotas, write_quota);
        write!(out, ",\"spec\":{{\"budget\":{}", spec.budget).unwrap();
        if let Some(basis) = &spec.fit_basis {
            out.push_str(",\"fitBasis\":");
            write_basis(&mut out, basis);
        }
        write!(out, ",\"hitMicros\":{},\"model\":", spec.hit_micros).unwrap();
        self.write_math_model(&mut out);
        write!(out, ",\"poolSize\":{},\"quotas\":", spec.pool_size).unwrap();
        match &spec.quotas {
            Quotas::Fitted => out.push_str("{\"mode\":\"fitted\"}"),
            Quotas::Explicit(counts) => {
                out.push_str("{\"counts\":");
                write_array(&mut out, counts, write_quota);
                out.push_str(",\"mode\":\"explicit\"}");
            }
        }
        write!(
            out,
            ",\"rtpMicros\":{},\"seed\":{},\"versions\":",
            spec.rtp_micros, spec.seed
        )
        .unwrap();
        write_versions(&mut out);
        let volatility = match spec.volatility {
            Volatility::Low => "low",
            Volatility::Medium => "medium",
            Volatility::High => "high",
        };
        write!(out, ",\"volatility\":\"{volatility}\"}},\"swaps\":").unwrap();
        write_array(&mut out, swaps, |out, swap| {
            write!(
                out,
                "{{\"replacementSeed\":{},\"retainedSeed\":{}}}",
                swap.replacement_seed, swap.retained_seed
            )
            .unwrap();
        });
        out.push('}');
        out
    }

    fn write_math_model(&self, out: &mut String) {
        let model = self.model();
        write!(
            out,
            "{{\"columns\":{},\"rows\":{},\"rules\":",
            model.columns, model.rows
        )
        .unwrap();
        match &model.rules {
            Rules::Any => out.push_str("{\"mode\":\"any\"}"),
            Rules::Lines { direction, paths } => {
                let direction = match direction {
                    Direction::Left => "left",
                    Direction::Right => "right",
                    Direction::Both => "both",
                };
                write!(
                    out,
                    "{{\"direction\":\"{direction}\",\"mode\":\"lines\",\"paths\":"
                )
                .unwrap();
                write_array(out, paths, |out, path| write_array(out, path, write_number));
                out.push('}');
            }
        }
        out.push_str(",\"strips\":");
        write_strips(out, &model.strips);
        out.push_str(",\"symbols\":");
        write_array(out, &model.symbols, |out, symbol| {
            // Validated ASCII symbol IDs contain no characters requiring escaping.
            write!(out, "{{\"id\":\"{}\",\"tiers\":", symbol.id).unwrap();
            write_array(out, &symbol.tiers, |out, tier| {
                write!(out, "{{\"award\":{},\"count\":{}}}", tier.award, tier.count).unwrap();
            });
            out.push('}');
        });
        out.push('}');
    }
}

fn write_versions(out: &mut String) {
    write!(out, "{{\"api\":{API_VERSION},\"engine\":{ENGINE_VERSION},\"estimator\":{},\"fitter\":{FITTER_REVISION}}}", super::ESTIMATOR_REVISION).unwrap();
}

fn write_basis(out: &mut String, basis: &FitBasis) {
    let mode = match basis.quota_mode {
        QuotaMode::Fitted => "fitted",
        QuotaMode::Explicit => "explicit",
    };
    write!(out, "{{\"quotaMode\":\"{mode}\",\"quotas\":").unwrap();
    write_array(out, &basis.quotas, write_quota);
    out.push_str(",\"strips\":");
    write_strips(out, &basis.strips);
    out.push('}');
}

fn write_quota(out: &mut String, quota: &Quota) {
    write!(
        out,
        "{{\"count\":{},\"key\":\"{}\"}}",
        quota.count, quota.key
    )
    .unwrap();
}

fn write_strips(out: &mut String, strips: &[Vec<u8>]) {
    write_array(out, strips, |out, strip| {
        write_array(out, strip, write_number)
    });
}

fn write_number(out: &mut String, value: &impl fmt::Display) {
    write!(out, "{value}").unwrap();
}

fn write_array<T>(out: &mut String, values: &[T], mut item: impl FnMut(&mut String, &T)) {
    out.push('[');
    for (index, value) in values.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        item(out, value);
    }
    out.push(']');
}

fn hash(domain: &[u8], text: &str) -> String {
    let mut digest = Sha256::new();
    digest.update(domain);
    digest.update(text.as_bytes());
    let mut hex = String::with_capacity(64);
    for byte in digest.finalize() {
        write!(hex, "{byte:02x}").unwrap();
    }
    hex
}
