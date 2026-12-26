//! Exact natural payout counts for the Studio drafts that TypeScript also
//! evaluates in `natural-base-lines-parity.test.ts`.
use emotiona_contract::{
    lines::{MatchDisposition, enumerate, trace_stops},
    resolution::{ResolvedSnapshot, resolve_lines},
};
use serde_json::Value;
use std::collections::BTreeMap;

/// Count every stop tuple by the sum of products of distinct line awards,
/// `total² − Σ line²`. Studio's sampled sigma estimates the mean of this term.
fn cross_terms(snapshot: &ResolvedSnapshot) -> BTreeMap<u128, u64> {
    let lengths = snapshot
        .snapshot()
        .definition
        .strips
        .each_ref()
        .map(|strip| strip.len() as u32);
    let mut stops = [0; 5];
    let mut counts = BTreeMap::new();
    for _ in 0..lengths.into_iter().map(u64::from).product() {
        let (total, squares) = trace_stops(snapshot, stops)
            .unwrap()
            .iter()
            .flat_map(|line| &line.matches)
            .filter(|award| award.disposition == MatchDisposition::Accepted)
            .map(|award| u128::from(award.amount.0))
            .fold((0, 0), |(total, squares), amount| {
                (total + amount, squares + amount * amount)
            });
        *counts.entry(total * total - squares).or_default() += 1;
        for (stop, length) in stops.iter_mut().zip(lengths).rev() {
            *stop += 1;
            if *stop < length {
                break;
            }
            *stop = 0;
        }
    }
    counts
}

fn json_counts(counts: impl IntoIterator<Item = (u128, u64)>) -> Value {
    Value::Object(
        counts
            .into_iter()
            .map(|(value, count)| (value.to_string(), count.into()))
            .collect(),
    )
}

#[test]
fn enumerates_the_studio_drafts_to_the_shared_counts() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../fixtures/natural-base-lines.json")).unwrap();
    assert_eq!(cases.len(), 2);
    for case in cases {
        let draft = case["draft"].as_str().unwrap();
        let snapshot = resolve_lines(&case["game"].to_string()).unwrap();
        let distribution = enumerate(&snapshot, None, 1_000_000).unwrap();
        assert_eq!(
            distribution.combinations,
            case["combinations"].as_u64().unwrap(),
            "{draft} combinations"
        );
        let payouts = distribution
            .counts
            .into_iter()
            .map(|(payout, count)| (u128::from(payout.0), count));
        assert_eq!(
            json_counts(payouts),
            case["counts"],
            "{draft} payout counts"
        );
        assert_eq!(
            json_counts(cross_terms(&snapshot)),
            case["crossTermCounts"],
            "{draft} cross term counts"
        );
    }
}
