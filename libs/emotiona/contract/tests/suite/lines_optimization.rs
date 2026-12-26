use emotiona_contract::{
    Amount,
    optimization::{Attempt, Rejection, Search, Settings},
    resolution::{read_canonical_lines, resolve_lines},
};
use serde_json::json;

#[test]
fn optimizer_changes_only_unlocked_counts_and_tied_awards_on_their_common_grid() {
    let source = resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": "demo", "modeId": "base",
            "modes": [{
                "id": "base", "symbols": ["A", "B"],
                "strips": [["A","B","B"], ["A"], ["A"], ["A"], ["A"]],
                "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
                "awards": [
                    {"symbolId":"A","count":3,"amount":["2"],"quantize":"exact"},
                    {"symbolId":"A","count":5,"amount":["2"],"quantize":"exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap();
    let settings: Settings = serde_json::from_value(json!({
        "iterations": 20, "samples": 32, "sampleSeed": vec![0; 32],
        "cap": "5000000", "targetHitPpm": 500_000,
        "awards": [
            {"symbolId":"A","count":5,"min":"1000000","max":"3000000","increment":"500000"},
            {"symbolId":"A","count":3,"min":"1000000","max":"3000000","increment":"1000000"}
        ],
        "ties": [[{"symbolId":"A","count":3},{"symbolId":"A","count":5}]],
        "counts": [
            {"reel":0,"symbolId":"A","min":0,"max":3},
            {"reel":0,"symbolId":"B","min":0,"max":3}
        ],
        "stopLocks": [{"reel":0,"stop":0},{"reel":0,"stop":2}]
    }))
    .unwrap();
    let search = Search::new(&source, &settings).unwrap();
    assert_eq!(search.iteration_count(), 6);
    let original = &source.snapshot().definition;
    let mut combinations = Vec::new();
    for i in 0..search.iteration_count() {
        let (candidate, _) = search.snapshot_at(i).unwrap().unwrap();
        let checked = read_canonical_lines(candidate.canonical_math()).unwrap();
        let next = &checked.snapshot().definition;
        assert_eq!(next.symbols, original.symbols);
        assert_eq!(next.mode_id, original.mode_id);
        assert_eq!(next.lines[0].rows, original.lines[0].rows);
        assert_eq!(next.lines[0].id, original.lines[0].id);
        assert_eq!(&next.strips[1..], &original.strips[1..]);
        assert_eq!(next.strips[0].len(), 3);
        assert_eq!(next.strips[0][0], "A");
        assert_eq!(next.strips[0][2], "B");
        assert_eq!(next.awards[0].count, 3);
        assert_eq!(next.awards[1].count, 5);
        assert_eq!(next.awards[0].amount, next.awards[1].amount);
        combinations.push((next.awards[0].amount, next.strips[0][1].clone()));
    }
    combinations.sort_unstable();
    let expected: Vec<_> = [1_000_000, 2_000_000, 3_000_000]
        .into_iter()
        .flat_map(|amount| ["A", "B"].map(|symbol| (Amount(amount), symbol.to_owned())))
        .collect();
    assert_eq!(combinations, expected);

    let mut settings = serde_json::to_value(settings).unwrap();
    settings["ties"] = json!([]);
    let settings: Settings = serde_json::from_value(settings).unwrap();
    let search = Search::new(&source, &settings).unwrap();
    assert!((0..search.iteration_count()).any(|i| matches!(
        search.evaluate(i),
        Some(Attempt::Rejected {
            reason: Rejection::AwardOrder,
            ..
        })
    )));
}

#[test]
fn bounded_strip_variants_measure_only_the_selected_reel() {
    let mut draft = json!({
        "version": 1, "evaluatorVersion": 1, "streamVersion": 1, "id": "demo", "modeId": "base",
        "modes": [{
            "id": "base", "symbols": ["A", "B"],
            "strips": [["A","B"], ["A"], ["A"], ["A"], ["A"]],
            "lines": [{"id":"middle","rows":[1,1,1,1,1]}],
            "awards": [{"symbolId":"A","count":5,"amount":["2"],"quantize":"exact"}]
        }]
    });
    let source = resolve_lines(&draft.to_string()).unwrap();
    let settings: Settings = serde_json::from_value(json!({
        "iterations": 5, "samples": 16, "sampleSeed": vec![0; 32],
        "cap": "5000000", "targetHitPpm": 500000,
        "constraints":{"requiredPayouts":["0"]},
        "stopLocks": [{"reel":0,"stop":0}],
        "variants": {"kind":"strip","reel":0,"min":2,"max":3,
                     "limits":[{"symbolId":"B","minSeparation":0,"maxStack":1,"maxVisible":3}],
                     "patches":[{"length":3,"stops":[[2,"A"]]},
                                {"length":2,"stops":[[0,"B"]]},
                                {"length":3,"stops":[[2,"B"]]},
                                {"length":2,"stops":[[1,"A"]]}]}
    }))
    .expect("accept the explicit strip scope");
    let search = Search::new(&source, &settings).unwrap();
    let (next, _) = search.snapshot_at(1).unwrap().unwrap();
    assert_eq!(next.snapshot().definition.strips[0], ["A", "B", "A"]);
    assert_eq!(
        next.snapshot().definition.strips[1..],
        source.snapshot().definition.strips[1..]
    );
    assert!(search.snapshot_at(2).unwrap().is_err());
    assert!(search.snapshot_at(3).unwrap().is_err());
    assert!(search.snapshot_at(4).unwrap().is_err());
    assert!(matches!(search.evaluate(1), Some(Attempt::Eligible { .. })));
    draft["maximumReturnPolicy"] = json!({"version": 1, "kind": "natural-limit"});
    let opted_in = resolve_lines(&draft.to_string()).unwrap();
    assert!(Search::new(&opted_in, &settings).is_none());
}

#[test]
fn feature_distribution_measures_settled_rounds_and_rejects_unobserved_required_awards() {
    let mut draft: serde_json::Value =
        serde_json::from_str(include_str!("../fixtures/free-spins-v5.json")).unwrap();
    let original = &mut draft["modes"][1];
    original.as_object_mut().unwrap().remove("strips");
    original["independentWeights"] = json!([["a", 1], ["star", 1]]);
    let source = resolve_lines(&draft.to_string()).unwrap();
    let mut input = json!({
        "iterations": 2, "samples": 16, "sampleSeed": vec![0; 32],
        "cap": "10000000", "targetHitPpm": 1000000,
        "variants": {"kind":"weights", "feature": true, "symbolId":"star",
                     "weights":[["a",1],["star",1]], "min":0, "max":60, "values":[0]}
    });
    let settings: Settings = serde_json::from_value(input.clone()).unwrap();
    let search = Search::new(&source, &settings).unwrap();
    let (snapshot, _) = search.snapshot_at(1).unwrap().unwrap();
    assert_eq!(
        snapshot.snapshot().definition.strips,
        source.snapshot().definition.strips
    );
    draft["modes"][1]["independentWeights"] = json!([["a", 1]]);
    assert_eq!(
        snapshot.math_hash(),
        resolve_lines(&draft.to_string()).unwrap().math_hash()
    );
    let Some(Attempt::Eligible { candidate }) = search.evaluate(1) else {
        panic!("the deterministic feature round should be eligible");
    };
    // 2× on entry, then 1× and 2× on the two Free Spins, on all 16 seeds.
    assert_eq!(candidate.metrics.total_units, 80_000_000);
    assert_eq!(candidate.metrics.hits, 16);
    input["constraints"]["requiredPayouts"] = json!(["7000000"]);
    let settings = serde_json::from_value(input).unwrap();
    assert!(matches!(
        Search::new(&source, &settings).unwrap().evaluate(1),
        Some(Attempt::Rejected {
            reason: Rejection::RequiredPayoutUnobserved,
            ..
        })
    ));
}
