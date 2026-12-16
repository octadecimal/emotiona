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
