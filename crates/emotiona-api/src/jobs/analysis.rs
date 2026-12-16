use std::collections::BTreeMap;

use axum::{
    Extension,
    extract::{Path, State},
    http::HeaderMap,
};
use emotiona_contract::{
    Amount, independent,
    lines::{EnumerationError, LINES_EVALUATOR_VERSION, enumerate},
    resolution::ResolvedSnapshot,
    win_rules,
};
use serde::Serialize;

use super::{
    Error, Result, blocking, generation, input::digest, json_artifact, slot, store, valid_id,
};
use crate::{AppState, auth::CurrentAccount};

#[derive(Serialize)]
#[serde(
    tag = "method",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
enum Distribution {
    Enumerated {
        combinations: String,
        counts: BTreeMap<Amount, u64>,
        uncapped_maximum: Option<Amount>,
    },
    Unavailable {
        combinations: String,
        limit: u64,
    },
    Unsupported {
        evaluator_version: u32,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    version: u8,
    input_digest: String,
    result_digest: String,
    snapshot_hash: String,
    cap: Amount,
    distribution: Distribution,
}

pub(super) async fn natural(
    State(state): State<AppState>,
    Extension(account): Extension<CurrentAccount>,
    Path(id): Path<String>,
) -> Result<(HeaderMap, Vec<u8>)> {
    if !valid_id(&id) {
        return Err(Error::Missing);
    }
    let permit = slot(&state)?;
    let bytes = blocking(move || {
        let _permit = permit;
        let evidence = store::evidence(&state.auth, &account, &id)?;
        let (result_digest, _) = store::artifact(&state.auth, &account, &id, "result", false)?;
        let (snapshot, cap, limit) =
            generation::analysis_input(&evidence.input, &evidence.job.snapshot_hash)?;
        let distribution = distribution(&snapshot, cap, limit)?;
        // Account access or run retention may have changed during computation.
        let input_digest = digest(&evidence.input);
        store::confirm_analysis_artifacts(
            &state.auth,
            &account,
            &id,
            &input_digest,
            &result_digest,
        )?;
        Ok(serde_json::to_vec(&Report {
            version: 1,
            input_digest,
            result_digest,
            snapshot_hash: evidence.job.snapshot_hash,
            cap,
            distribution,
        })?)
    })
    .await?;
    json_artifact(&digest(&bytes), bytes)
}

fn distribution(snapshot: &ResolvedSnapshot, cap: Amount, limit: u64) -> Result<Distribution> {
    let evaluator_version = snapshot.snapshot().evaluator_version;
    if !matches!(
        evaluator_version,
        LINES_EVALUATOR_VERSION
            | independent::EVALUATOR_VERSION
            | win_rules::EVALUATOR_VERSION
            | win_rules::TOPOLOGY_EVALUATOR_VERSION
    ) {
        return Ok(Distribution::Unsupported { evaluator_version });
    }
    // Current generation executes one complete paid Lines grid. The cap clips
    // its total nonnegative award. Derive capped counts and the uncapped maximum
    // in one enumeration, without using the targeted discovery stream.
    let (enumerated, uncapped) = match enumerate(snapshot, None, limit) {
        result @ Ok(_) => (result, true),
        Err(EnumerationError::AwardOverflow) => (enumerate(snapshot, Some(cap), limit), false),
        Err(error) => (Err(error), false),
    };
    match enumerated {
        Ok(exact) => {
            let maximum = exact.counts.last_key_value().map(|(payout, _)| *payout);
            let mut counts = BTreeMap::new();
            for (payout, count) in exact.counts {
                *counts.entry(payout.min(cap)).or_default() += count;
            }
            Ok(Distribution::Enumerated {
                combinations: exact.combinations.to_string(),
                counts,
                uncapped_maximum: maximum.filter(|_| uncapped),
            })
        }
        Err(EnumerationError::CombinationLimit {
            combinations,
            limit,
        }) => Ok(Distribution::Unavailable {
            combinations: combinations.to_string(),
            limit,
        }),
        Err(_) => Err(Error::Corrupt),
    }
}
