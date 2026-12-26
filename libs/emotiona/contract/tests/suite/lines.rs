use emotiona_contract::{Amount, Payload, Round, Snapshot};
use serde_json::{Value, json};

fn vectors() -> Value {
    serde_json::from_str(include_str!("../fixtures/lines-v1.json")).unwrap()
}

fn read(value: Value) -> Result<Vec<Round>, String> {
    let snapshot: Snapshot =
        serde_json::from_value(value["snapshot"].clone()).map_err(|error| error.to_string())?;
    let rounds: Vec<Round> =
        serde_json::from_value(value["rounds"].clone()).map_err(|error| error.to_string())?;
    for round in &rounds {
        round.validate(&snapshot)?;
    }
    Ok(rounds)
}

#[test]
fn reads_the_known_stop_rounds() {
    let rounds = read(vectors()).unwrap();
    let [win, loss] = rounds.as_slice() else {
        panic!("expected one winning and one losing round");
    };
    assert_eq!(win.id, "win");
    assert_eq!(loss.id, "loss");
    assert_eq!(win.wager, Amount(1_000_000));
    assert_eq!(loss.wager, Amount(1_000_000));
    assert_eq!(
        win.events
            .iter()
            .map(|event| (event.id.as_str(), event.delta.0, event.running_total.0))
            .collect::<Vec<_>>(),
        [
            ("win-start", 0, 0),
            ("win-grid", 0, 0),
            ("win-wins", 0, 0),
            ("win-top", 2_000_000, 2_000_000),
            ("win-bottom", 750_000, 2_750_000),
            ("win-complete", 0, 2_750_000),
        ]
    );
    assert_eq!(
        loss.events
            .iter()
            .map(|event| (event.id.as_str(), event.delta.0, event.running_total.0))
            .collect::<Vec<_>>(),
        [
            ("loss-start", 0, 0),
            ("loss-grid", 0, 0),
            ("loss-wins", 0, 0),
            ("loss-complete", 0, 0),
        ]
    );
    let Payload::GridRevealed { stops, columns } = &win.events[1].payload else {
        panic!("expected winning reveal");
    };
    assert_eq!(*stops, [0, 0, 0, 0, 0]);
    assert_eq!(columns[0], ["amber", "blue", "amber"]);
    let Payload::GridRevealed { stops, columns } = &loss.events[1].payload else {
        panic!("expected losing reveal");
    };
    assert_eq!(*stops, [1, 0, 1, 1, 1]);
    assert_eq!(columns[0], ["blue", "amber", "blue"]);
    let Payload::WinsEvaluated { wins } = &win.events[2].payload else {
        panic!("expected winning lines");
    };
    assert_eq!(wins.len(), 2);
    assert_eq!(wins[0].line_id, "top");
    assert_eq!(wins[0].positions, [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
    assert_eq!(wins[1].line_id, "bottom");
    assert_eq!(wins[1].positions, [[0, 2], [1, 2], [2, 2]]);
    assert!(matches!(&loss.events[2].payload, Payload::WinsEvaluated { wins } if wins.is_empty()));
}

#[test]
fn rejects_unsupported_or_inconsistent_records() {
    for (pointer, replacement, message) in [
        (
            "/rounds/0/events/0/payload/kind",
            json!("unknown-event"),
            "unknown variant",
        ),
        ("/snapshot/version", json!(2), "unsupported version"),
        (
            "/snapshot/definition/version",
            json!(2),
            "unsupported version",
        ),
        (
            "/snapshot/evaluatorVersion",
            json!(2),
            "unsupported version",
        ),
        ("/rounds/0/version", json!(2), "unsupported version"),
        (
            "/snapshot/definition/strips/0/0",
            json!("dangling"),
            "invalid strip",
        ),
        ("/rounds/0/wager", json!("1000000.1"), "invalid amount"),
        (
            "/rounds/0/wager",
            json!("18446744073709551616"),
            "invalid amount",
        ),
        ("/rounds/0/wager", json!(1000000), "invalid type"),
        ("/rounds/0/wager", json!("999999"), "invalid total wager"),
        (
            "/rounds/0/events/3/runningTotal",
            json!("1999999"),
            "invalid event ledger",
        ),
        (
            "/rounds/0/events/3/sequence",
            json!(4),
            "invalid event ledger",
        ),
        (
            "/rounds/0/events/3/modePath/0",
            json!("feature"),
            "invalid event ledger",
        ),
        (
            "/rounds/0/events/3/id",
            json!("win-start"),
            "invalid event IDs",
        ),
        (
            "/rounds/0/events/3/delta",
            json!("1999999"),
            "invalid award credit",
        ),
        (
            "/rounds/0/events/1/payload/columns/0/2",
            json!("blue"),
            "grid disagrees",
        ),
        (
            "/rounds/0/events/2/payload/wins/0/positions/3/1",
            json!(1),
            "invalid winning positions",
        ),
    ] {
        let mut value = vectors();
        *value.pointer_mut(pointer).unwrap() = replacement;
        let failure = read(value).unwrap_err();
        assert!(failure.contains(message), "{pointer}: {failure}");
    }
}

#[test]
fn rejects_a_missing_win_even_when_the_remaining_ledger_balances() {
    let mut value = vectors();
    value["rounds"][0]["events"][2]["payload"]["wins"]
        .as_array_mut()
        .unwrap()
        .pop();
    let events = value["rounds"][0]["events"].as_array_mut().unwrap();
    events.remove(4);
    events[4]["sequence"] = json!(4);
    events[4]["runningTotal"] = json!("2000000");
    assert_eq!(read(value).unwrap_err(), "missing or unexpected line win");
}

#[test]
fn rejects_unknown_fields_on_marker_events() {
    let mut value = vectors();
    value["rounds"][0]["events"][0]["payload"]["version"] = json!(2);
    assert!(read(value).unwrap_err().contains("unknown field"));
}
