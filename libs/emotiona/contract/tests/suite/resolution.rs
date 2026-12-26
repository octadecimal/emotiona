use emotiona_contract::resolution::{read_canonical_lines, resolve_lines};
use serde_json::{Value, json};

const CANONICAL: &str = include_str!("../fixtures/lines-v1-math.txt");
const HASH: &str = "e3dc29ed2c83d8128d8b3643ed889666cc5a64204ae854d987cdb0028c6b5689";

fn draft() -> Value {
    let fixture: Value = serde_json::from_str(include_str!("../fixtures/lines-v1.json")).unwrap();
    let definition = &fixture["snapshot"]["definition"];
    json!({
        "version": 1,
        "evaluatorVersion": 1,
        "streamVersion": 1,
        "id": definition["id"],
        "modeId": definition["modeId"],
        "modes": [
            {
                "id": "shared",
                "symbols": definition["symbols"],
                "strips": definition["strips"],
                "lines": definition["lines"],
                "awards": [
                    {"symbolId": "amber", "count": 3, "amount": ["0.75"], "quantize": "exact"},
                    {"symbolId": "amber", "count": 4, "amount": ["1"], "quantize": "exact"},
                    {"symbolId": "amber", "count": 5, "amount": ["2"], "quantize": "exact"}
                ]
            },
            {"id": definition["modeId"], "parent": "shared"}
        ]
    })
}

#[test]
fn pins_resolved_lines_bytes_and_hash() {
    let result = resolve_lines(&draft().to_string());
    assert!(
        result.is_ok(),
        "the shared Lines draft should resolve: {result:?}"
    );
    let resolved = result.unwrap();
    assert_eq!(resolved.canonical_math(), CANONICAL.trim_end().as_bytes());
    assert_eq!(resolved.math_hash(), HASH);
}

#[test]
fn reopens_canonical_lines_without_authoring_provenance() {
    let source = CANONICAL.trim_end();
    let resolved = read_canonical_lines(source.as_bytes()).unwrap();
    assert_eq!(resolved.math_hash(), HASH);
    assert_eq!(resolved.snapshot().id, HASH);
    assert_eq!(resolved.stream_version(), 1);
    assert_eq!(resolved.canonical_math(), source.as_bytes());
    assert!(read_canonical_lines(CANONICAL.as_bytes()).is_err());
    assert!(read_canonical_lines(source.replacen(",1,1,1,1,", ",1,1,1,2,", 1).as_bytes()).is_err());
}

fn reject(value: &Value, message: &str) {
    let error = resolve_lines(&value.to_string()).unwrap_err();
    assert!(
        error.contains(message),
        "{error:?} should contain {message:?}"
    );
}

#[test]
fn normalizes_exact_awards_from_shared_vectors() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../fixtures/lines-v1-exact.json")).unwrap();
    for case in cases {
        let mut draft = draft();
        draft["modes"][0]["awards"][0]["amount"] = case["amount"].clone();
        draft["modes"][0]["awards"][0]["quantize"] = case["quantize"].clone();
        if let Some(error) = case["error"].as_str() {
            reject(&draft, error);
        } else {
            let result = resolve_lines(&draft.to_string()).unwrap();
            let units = result.snapshot().definition.awards[0].amount.0;
            assert_eq!(units.to_string(), case["units"].as_str().unwrap(), "{case}");
        }
    }
}

#[test]
fn separates_sources_and_presentation_from_math_but_preserves_reel_order() {
    let mut draft = draft();
    let root = &mut draft["modes"][0];
    for field in ["symbols", "lines", "awards"] {
        root[field].as_array_mut().unwrap().reverse();
    }
    draft["modes"][0]["awards"][2]["amount"] = json!(["6/8"]);
    draft["presentation"] = json!({"label":"Lines 🟠","layout":"portrait"});
    draft["targetHash"] = json!("a".repeat(64));
    draft["id"] = json!("copy");
    // Add the same executable strips as a local override, then put the child first.
    draft["modes"][1]["strips"] = draft["modes"][0]["strips"].clone();
    draft["modes"].as_array_mut().unwrap().reverse();
    let resolved = resolve_lines(&draft.to_string()).unwrap();
    assert_eq!(resolved.math_hash(), HASH);
    assert_eq!(resolved.snapshot().id, HASH);
    assert_eq!(resolved.snapshot().definition.id, "copy");
    assert_eq!(resolved.presentation().unwrap().label, "Lines 🟠");
    assert_eq!(resolved.target_hash().unwrap(), "a".repeat(64));
    assert_eq!(resolved.stream_version(), 1);

    draft["modes"][0]["strips"][0][0] = json!("coral");
    let mutated = resolve_lines(&draft.to_string()).unwrap();
    assert_ne!(mutated.math_hash(), HASH);
    assert_eq!(mutated.snapshot().definition.strips[0], ["coral", "blue"]);

    draft["modes"][0]["strips"] = Value::Null;
    assert_eq!(resolve_lines(&draft.to_string()).unwrap().math_hash(), HASH);
}

#[test]
fn evaluates_original_rounds_against_the_resolved_math() {
    let fixture: Value = serde_json::from_str(include_str!("../fixtures/lines-v1.json")).unwrap();
    let resolved = resolve_lines(&draft().to_string()).unwrap();
    let mut rounds: Vec<emotiona_contract::Round> =
        serde_json::from_value(fixture["rounds"].clone()).unwrap();
    assert_eq!(rounds[0].snapshot_id, "cyclic-lines-resolved");
    assert_eq!(resolved.snapshot().definition.id, "cyclic-lines");
    for (round, total) in rounds.iter_mut().zip([2_750_000, 0]) {
        round.snapshot_id = resolved.snapshot().id.clone();
        round.validate(resolved.snapshot()).unwrap();
        assert_eq!(round.events.last().unwrap().running_total.0, total);
    }
}

#[test]
fn rejects_invalid_graphs_references_and_dimensions() {
    let cases: &[(&str, Value, &str)] = &[
        ("/modes/0/id", json!("base"), "duplicate mode ID"),
        ("/modes/1/parent", json!("absent"), "unknown mode reference"),
        ("/modes/0/symbols/1", json!("amber"), "invalid symbol IDs"),
        ("/modes/0/lines/1/id", json!("top"), "invalid lines"),
        (
            "/modes/0/lines/1/rows",
            json!([0, 0, 0, 0, 0]),
            "invalid lines",
        ),
        ("/modes/0/awards/1/count", json!(3), "invalid awards"),
        ("/modes/0/strips/0/0", json!("absent"), "invalid strip"),
        ("/modes/0/strips/0", json!([]), "invalid strip"),
        (
            "/modes/0/strips/0",
            json!(vec!["amber"; 4097]),
            "array exceeds",
        ),
        (
            "/modes/0/awards/0/amount",
            json!(vec!["1"; 32]),
            "array exceeds",
        ),
        (
            "/modes/0/awards/0",
            json!(["amber", 3, ["1"], "exact"]),
            "resolution object",
        ),
        ("/version", json!(2), "unsupported version"),
        ("/evaluatorVersion", json!(2), "unsupported version"),
        ("/streamVersion", json!(2), "unsupported version"),
    ];
    for (pointer, replacement, message) in cases {
        let mut draft = draft();
        *draft.pointer_mut(pointer).unwrap() = replacement.clone();
        reject(&draft, message);
    }

    let mut cyclic = draft();
    cyclic["modes"][0]["parent"] = json!("base");
    reject(&cyclic, "cyclic inheritance");

    let mut too_deep = draft();
    too_deep["modes"][1]["parent"] = json!("layer-0");
    for index in 0..15 {
        let parent = if index == 14 {
            "shared".into()
        } else {
            format!("layer-{}", index + 1)
        };
        too_deep["modes"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id": format!("layer-{index}"), "parent": parent}));
    }
    reject(&too_deep, "inheritance exceeds depth limit");
}

#[test]
fn rejects_duplicate_keys_and_noncanonical_json_integers_before_normalization() {
    let raw = draft().to_string();
    for (key, replacement) in [
        (r#""version":1"#, r#""version":1,"ver\u0073ion":1"#),
        (r#""count":3"#, r#""count":3,"count":3"#),
        (r#""quantize":"exact""#, r#""quantize":{"exact":null}"#),
        (r#""count":3"#, r#""count":3e0"#),
        (r#""count":3"#, r#""count":3.0"#),
        (r#""count":3"#, r#""count":4294967296"#),
        (r#""rows":[0,0,0,0,0]"#, r#""rows":[-0,0,0,0,0]"#),
    ] {
        assert!(raw.contains(key));
        let invalid = raw.replacen(key, replacement, 1);
        assert!(resolve_lines(&invalid).is_err(), "{invalid}");
    }
    assert!(resolve_lines(&format!("{raw}{}", " ".repeat(256 * 1024))).is_err());
}
