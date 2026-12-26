use emotiona_contract::{
    Amount,
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{Context, Effect, Evaluation, Payload, RoundError, Rules, Scope, Variable, play_round},
    stream::{DrawStream, StreamError},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{cell::Cell, num::NonZeroU32};

#[derive(Deserialize)]
struct StreamVectors {
    version: u32,
    bounds: Vec<NonZeroU32>,
    vectors: Vec<StreamVector>,
}

#[derive(Deserialize)]
struct StreamVector {
    seed: String,
    draws: Vec<[u32; 2]>,
}

#[test]
fn v1_stream_matches_fixed_vectors_after_restart() {
    let vectors: StreamVectors =
        serde_json::from_str(include_str!("../fixtures/stream-v1.json")).unwrap();
    for vector in vectors.vectors {
        let seed = std::array::from_fn(|i| {
            u8::from_str_radix(&vector.seed[2 * i..2 * i + 2], 16).unwrap()
        });
        for _ in 0..2 {
            let mut stream = DrawStream::new(vectors.version, seed).unwrap();
            let draws: Vec<_> = vectors
                .bounds
                .iter()
                .map(|&bound| {
                    let draw = stream.draw(bound).unwrap();
                    [draw.value, draw.rejected]
                })
                .collect();
            assert_eq!(draws, vector.draws, "seed {}", vector.seed);
        }
    }
    assert!(matches!(
        DrawStream::new(2, [0; 32]),
        Err(StreamError::UnsupportedVersion)
    ));
}

fn snapshot() -> ResolvedSnapshot {
    let fixture: Value = serde_json::from_str(include_str!("../fixtures/lines-v1.json")).unwrap();
    let definition = &fixture["snapshot"]["definition"];
    resolve_lines(
        &json!({
            "version": 1, "evaluatorVersion": 1, "streamVersion": 1,
            "id": definition["id"], "modeId": definition["modeId"],
            "modes": [{
                "id": definition["modeId"], "symbols": definition["symbols"],
                "strips": definition["strips"], "lines": definition["lines"],
                "awards": [
                    {"symbolId": "amber", "count": 3, "amount": ["0.75"], "quantize": "exact"},
                    {"symbolId": "amber", "count": 4, "amount": ["1"], "quantize": "exact"},
                    {"symbolId": "amber", "count": 5, "amount": ["2"], "quantize": "exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap()
}

struct Evaluator<F>(F);

impl<F: Fn(&Context<'_>) -> Option<Effect>> Evaluation for Evaluator<F> {
    fn version(&self) -> u32 {
        1
    }

    fn step(&self, context: &Context<'_>) -> Result<Option<Effect>, &'static str> {
        Ok(self.0(context))
    }
}

fn award(id: &str, amount: u64) -> Effect {
    Effect::Credit {
        id: id.into(),
        amount: Amount(amount),
    }
}

#[test]
fn repeats_the_exact_cap_ledger_and_never_requests_another_effect() {
    let expected: Value =
        serde_json::from_str(include_str!("../fixtures/seeded-cap-v1.json")).unwrap();
    let rules = Rules {
        step_limit: 10,
        cap: Some(Amount(5_000_000_000)),
    };
    let snapshot = snapshot();
    let evaluate = || {
        let evaluator = Evaluator(|context: &Context<'_>| {
            Some(match context.events().len() {
                1 => Effect::BeginSpin,
                step @ 2..=6 => {
                    let reel = step - 2;
                    Effect::Draw {
                        id: format!("reel-{reel}"),
                        bound: NonZeroU32::new(
                            context.definition().strips[reel].len().try_into().unwrap(),
                        )
                        .unwrap(),
                    }
                }
                7 => Effect::RevealLines {
                    stops: std::array::from_fn(|reel| match &context.events()[2 + reel].payload {
                        Payload::Drawn { value, .. } => *value,
                        event => panic!("expected a draw, got {event:?}"),
                    }),
                },
                8 => award("base-pay", 4_800_000_000),
                9 => Effect::EnterFeature {
                    mode: "bonus".into(),
                },
                10 => award("bonus-pay", 700_000_000),
                _ => panic!("hard cap must prevent another evaluator call"),
            })
        });
        play_round(&snapshot, [0; 32], rules, &evaluator).map(|round| json!(round))
    };
    assert_eq!(evaluate(), Ok(expected.clone()));
    assert_eq!(evaluate(), Ok(expected));
}

fn set(scope: Scope, value: Variable) -> Effect {
    Effect::SetVariable {
        scope,
        id: "value".into(),
        value,
    }
}

fn enter(mode: &str) -> Effect {
    Effect::EnterFeature { mode: mode.into() }
}

#[test]
fn scopes_reset_at_spin_and_feature_boundaries_and_between_rounds() {
    let evaluator = Evaluator(|context: &Context<'_>| {
        let round = context.variable(Scope::Round, "value");
        let feature = context.variable(Scope::Feature, "value");
        let spin = context.variable(Scope::Spin, "value");
        Some(match context.events().len() {
            1 => {
                assert_eq!((round, feature, spin), (None, None, None));
                set(Scope::Round, Variable::Counter(5))
            }
            2 => enter("parent"),
            3 => set(Scope::Feature, Variable::Flag(true)),
            4 => Effect::BeginSpin,
            5 => set(Scope::Spin, Variable::Counter(7)),
            6 => {
                assert_eq!(spin, Some(Variable::Counter(7)));
                Effect::BeginSpin
            }
            7 => {
                assert_eq!(spin, None);
                enter("child")
            }
            8 => {
                assert_eq!(feature, None);
                set(Scope::Feature, Variable::Flag(false))
            }
            9 => {
                assert_eq!(feature, Some(Variable::Flag(false)));
                Effect::ExitFeature
            }
            10 => {
                assert_eq!(feature, Some(Variable::Flag(true)));
                assert_eq!(spin, None);
                Effect::ExitFeature
            }
            11 => {
                assert_eq!(feature, None);
                assert_eq!(round, Some(Variable::Counter(5)));
                Effect::Finish
            }
            _ => panic!("round should be finished"),
        })
    });
    let snapshot = snapshot();
    let round = play_round(&snapshot, [0; 32], Rules::default(), &evaluator).unwrap();
    let value = json!(&round);
    assert_eq!(
        value["events"][9]["modePath"],
        json!(["base", "parent", "child"])
    );
    assert_eq!(value["events"][11]["payload"]["reason"], "finished");
    assert_eq!(
        json!(play_round(&snapshot, [0; 32], Rules::default(), &evaluator).unwrap()),
        value
    );
}

fn rejects(effects: Vec<Effect>, rules: Rules, expected: RoundError) {
    let effects = std::cell::RefCell::new(effects.into_iter());
    let evaluator = Evaluator(|_: &Context<'_>| effects.borrow_mut().next());
    assert_eq!(
        play_round(&snapshot(), [0; 32], rules, &evaluator).unwrap_err(),
        expected
    );
}

#[test]
fn rejects_unfinished_rounds_and_invalid_transitions_or_variables() {
    for (effects, error) in [
        (vec![], RoundError::Unfinished),
        (vec![enter("bonus"), Effect::Finish], RoundError::Unfinished),
        (vec![Effect::ExitFeature], RoundError::NoActiveFeature),
        (
            vec![set(Scope::Spin, Variable::Counter(1))],
            RoundError::InactiveScope,
        ),
        (
            vec![set(Scope::Feature, Variable::Flag(true))],
            RoundError::InactiveScope,
        ),
        (
            vec![
                set(Scope::Round, Variable::Flag(true)),
                set(Scope::Round, Variable::Counter(1)),
            ],
            RoundError::VariableTypeMismatch,
        ),
        (
            vec![Effect::RevealLines {
                stops: [2, 0, 0, 0, 0],
            }],
            RoundError::InvalidStop,
        ),
        (
            (0..17).map(|_| enter("nested")).collect(),
            RoundError::FeatureDepth,
        ),
    ] {
        rejects(effects, Rules::default(), error);
    }
}

#[test]
fn rejects_duplicate_credits_and_overflow_and_accepts_exact_cap() {
    rejects(
        vec![award("once", 1), award("once", 2)],
        Rules::default(),
        RoundError::DuplicateAward,
    );
    rejects(
        vec![award("maximum", u64::MAX), award("overflow", 1)],
        Rules::default(),
        RoundError::AwardOverflow,
    );
    let evaluator = Evaluator(|context: &Context<'_>| {
        assert_eq!(context.events().len(), 1, "cap must finish on equality");
        Some(award("maximum", u64::MAX))
    });
    let rules = Rules {
        cap: Some(Amount(u64::MAX)),
        step_limit: 1,
    };
    let round = play_round(&snapshot(), [0; 32], rules, &evaluator).unwrap();
    assert_eq!(round.total(), Amount(u64::MAX).into());

    let evaluator = Evaluator(|context: &Context<'_>| {
        Some(match context.events().len() {
            1 => award("first", 1),
            2 => award("maximum", u64::MAX),
            _ => panic!("the clipped credit must finish the round"),
        })
    });
    let rules = Rules {
        step_limit: 2,
        ..rules
    };
    let round = play_round(&snapshot(), [0; 32], rules, &evaluator).unwrap();
    assert_eq!(round.total(), Amount(u64::MAX).into());
    assert_eq!(round.events()[2].delta, Amount(u64::MAX - 1));
}

#[test]
fn rejects_invalid_rules_versions_and_evaluator_failures() {
    struct Versioned(u32);

    impl Evaluation for Versioned {
        fn version(&self) -> u32 {
            self.0
        }

        fn step(&self, _: &Context<'_>) -> Result<Option<Effect>, &'static str> {
            assert_eq!(self.0, 1, "an unsupported evaluator must not run");
            Err("missing rule")
        }
    }

    let rules = Rules::default();
    let invalid = Rules {
        cap: Some(Amount(0)),
        ..rules
    };
    let snapshot = snapshot();
    for (rules, version, expected) in [
        (invalid, 1, RoundError::InvalidRules),
        (rules, 2, RoundError::UnsupportedEvaluatorVersion),
        (rules, 1, RoundError::Evaluation("missing rule")),
    ] {
        assert_eq!(
            play_round(&snapshot, [0; 32], rules, &Versioned(version)).unwrap_err(),
            expected
        );
    }
}

#[test]
fn enforces_budget_before_each_call_and_allows_finish_on_last_step() {
    let calls = Cell::new(0);
    let evaluator = Evaluator(|_: &Context<'_>| {
        calls.set(calls.get() + 1);
        Some(Effect::BeginSpin)
    });
    let snapshot = snapshot();
    let rules = Rules {
        step_limit: 2,
        ..Rules::default()
    };
    assert_eq!(
        play_round(&snapshot, [0; 32], rules, &evaluator).unwrap_err(),
        RoundError::StepLimit
    );
    assert_eq!(calls.get(), 2);
    for step_limit in [0, Rules::default().step_limit + 1] {
        let rules = Rules {
            step_limit,
            ..rules
        };
        assert_eq!(
            play_round(&snapshot, [0; 32], rules, &evaluator).unwrap_err(),
            RoundError::InvalidRules
        );
    }
    assert_eq!(calls.get(), 2);
    let evaluator = Evaluator(|context: &Context<'_>| {
        Some(if context.events().len() == 1 {
            Effect::BeginSpin
        } else {
            Effect::Finish
        })
    });
    assert!(play_round(&snapshot, [0; 32], rules, &evaluator).is_ok());
}
