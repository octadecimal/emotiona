use emotiona_contract::{
    Amount,
    modes::{Action, Binary, Control, Expr, InvalidProgram, Kind, Mode, On, Program, Trigger},
    resolution::{ResolvedSnapshot, resolve_lines},
    round::{Payload, RoundError, Rules, Scope, Variable},
};
use serde_json::{Value, json};
use std::num::NonZeroU32;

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
                    {"symbolId": "amber", "count": 3, "amount": ["0.75"], "quantize": "exact"}
                ]
            }]
        })
        .to_string(),
    )
    .unwrap()
}

fn program(modes: &[&str]) -> Program {
    Program {
        base: "base".into(),
        modes: modes
            .iter()
            .map(|id| ((*id).into(), Mode::default()))
            .collect(),
        variables: [Scope::Round, Scope::Feature, Scope::Spin]
            .into_iter()
            .map(|scope| (scope, "count".into(), Kind::Counter))
            .collect(),
    }
}

fn counter(n: u32) -> Expr {
    Expr::Literal(Variable::Counter(n))
}

fn amount(n: u64) -> Expr {
    Expr::Literal(Variable::Amount(Amount(n)))
}

fn binary(op: Binary, left: Expr, right: Expr) -> Expr {
    Expr::Binary(op, Box::new(left), Box::new(right))
}

fn read(scope: Scope) -> Expr {
    Expr::Read(scope, "count".into())
}

fn unset(scope: Scope) -> Expr {
    Expr::Not(Box::new(Expr::IsSet(scope, "count".into())))
}

fn set(scope: Scope, value: Expr) -> Action {
    Action::Set {
        scope,
        id: "count".into(),
        value,
    }
}

fn credit(units: u64) -> Action {
    Action::Credit {
        id: "pay".into(),
        amount: amount(units),
    }
}

fn trigger(on: On, actions: Vec<Action>, control: Control) -> Trigger {
    Trigger {
        on,
        priority: 0,
        when: Expr::Literal(Variable::Flag(true)),
        actions,
        control: Some(control),
    }
}

fn put(program: &mut Program, mode: &str, id: &str, trigger: Trigger) {
    program
        .modes
        .get_mut(mode)
        .unwrap()
        .overrides
        .insert(id.into(), Some(trigger));
}

#[test]
fn nested_returns_restore_only_the_caller_feature_and_each_round_starts_clean() {
    use Scope::{Feature, Round, Spin};
    let mut program = program(&["base", "parent", "child"]);
    let mut start = trigger(
        On::RoundStart,
        vec![set(Round, counter(1))],
        Control::BeginSpin,
    );
    start.when = unset(Round);
    put(&mut program, "base", "start", start);
    put(
        &mut program,
        "base",
        "spin",
        trigger(
            On::SpinStart,
            vec![set(Spin, counter(99))],
            Control::Push("parent".into()),
        ),
    );
    put(
        &mut program,
        "parent",
        "enter",
        trigger(
            On::FeatureEnter,
            vec![set(Feature, counter(7))],
            Control::BeginSpin,
        ),
    );
    put(
        &mut program,
        "parent",
        "spin",
        trigger(
            On::SpinStart,
            vec![set(Spin, counter(88))],
            Control::Push("child".into()),
        ),
    );
    let mut child = trigger(
        On::FeatureEnter,
        vec![
            set(Feature, counter(8)),
            set(Round, binary(Binary::Add, read(Round), counter(2))),
        ],
        Control::Return,
    );
    child.when = binary(Binary::And, unset(Feature), unset(Spin));
    put(&mut program, "child", "enter", child);
    let mut parent = trigger(On::FeatureReturn, vec![], Control::Return);
    parent.when = binary(
        Binary::And,
        unset(Spin),
        binary(Binary::Equal, read(Feature), counter(7)),
    );
    put(&mut program, "parent", "resume", parent);
    let mut finish = trigger(On::FeatureReturn, vec![credit(20)], Control::Finish);
    finish.when = binary(
        Binary::And,
        unset(Feature),
        binary(Binary::Equal, read(Round), counter(3)),
    );
    put(&mut program, "base", "resume", finish);

    let compiled = program.compile().unwrap();
    let snapshot = snapshot();
    let play = || compiled.play(&snapshot, [0; 32], Rules::default()).unwrap();
    let round = play();
    let exits: Vec<_> = round
        .events()
        .iter()
        .filter(|event| matches!(event.payload, Payload::FeatureExited))
        .map(|event| &event.mode_path)
        .collect();
    assert_eq!(
        exits,
        [&["base", "parent", "child"][..], &["base", "parent"][..]]
    );
    assert_eq!(round.total(), Amount(20).into());
    assert_eq!(json!(round), json!(play()));
}

#[test]
fn reset_unwinds_every_frame_without_dispatching_intermediate_returns() {
    let mut program = program(&["base", "parent", "child"]);
    for (mode, on, control) in [
        ("base", On::RoundStart, Control::Push("parent".into())),
        ("parent", On::FeatureEnter, Control::Push("child".into())),
        ("child", On::FeatureEnter, Control::Reset),
        ("base", On::FeatureReturn, Control::Finish),
    ] {
        put(
            &mut program,
            mode,
            if on == On::FeatureReturn {
                "resume"
            } else {
                "start"
            },
            trigger(on, vec![], control),
        );
    }
    put(
        &mut program,
        "parent",
        "resume",
        trigger(On::FeatureReturn, vec![credit(55)], Control::Return),
    );
    let round = program
        .compile()
        .unwrap()
        .play(&snapshot(), [0; 32], Rules::default())
        .unwrap();
    assert_eq!(round.total(), Amount(0).into());
    assert_eq!(
        round
            .events()
            .iter()
            .filter(|event| matches!(event.payload, Payload::FeatureExited))
            .count(),
        2
    );
    assert_eq!(round.events().last().unwrap().mode_path, ["base"]);
}

#[test]
fn ordered_triggers_use_the_same_guard_state_and_apply_actions_in_order() {
    let mut program = program(&["base"]);
    let mut first = trigger(
        On::RoundStart,
        vec![set(Scope::Round, counter(5))],
        Control::Finish,
    );
    first.priority = 10;
    put(&mut program, "base", "z-first", first);
    for (id, op, operand) in [("b", Binary::Multiply, 2), ("a", Binary::Add, 1)] {
        let mut rule = trigger(
            On::RoundStart,
            vec![set(
                Scope::Round,
                binary(op, read(Scope::Round), counter(operand)),
            )],
            Control::Finish,
        );
        rule.control = None;
        rule.when = unset(Scope::Round);
        put(&mut program, "base", id, rule);
    }
    let round = program
        .compile()
        .unwrap()
        .play(&snapshot(), [0; 32], Rules::default())
        .unwrap();
    let counters: Vec<_> = round
        .events()
        .iter()
        .filter_map(|event| match event.payload {
            Payload::VariableSet {
                value: Variable::Counter(value),
                ..
            } => Some(value),
            _ => None,
        })
        .collect();
    assert_eq!(counters, [5, 6, 12]);

    let cap = Rules {
        cap: Some(Amount(5)),
        ..Rules::default()
    };
    put(
        &mut program,
        "base",
        "conflict",
        trigger(On::RoundStart, vec![credit(5)], Control::BeginSpin),
    );
    assert_eq!(
        program
            .compile()
            .unwrap()
            .play(&snapshot(), [0; 32], cap)
            .unwrap_err(),
        RoundError::Evaluation("conflicting mode controls")
    );
}

#[test]
fn inheritance_overrides_revert_and_detach_preserve_resolved_meaning() {
    let mut program = program(&["base", "defaults"]);
    program.modes.get_mut("base").unwrap().parent = Some("defaults".into());
    let paying = |units| trigger(On::RoundStart, vec![credit(units)], Control::Finish);
    put(&mut program, "defaults", "settle", paying(6));
    let snapshot = snapshot();
    let play = |p: &Program| {
        p.compile()
            .unwrap()
            .play(&snapshot, [0; 32], Rules::default())
            .unwrap()
    };
    let inherited = json!(play(&program));

    put(&mut program, "base", "settle", paying(9));
    let overridden = json!(play(&program));
    assert_eq!(overridden["total"], "9");
    assert_ne!(overridden["snapshotId"], inherited["snapshotId"]);
    assert!(program.modes.get_mut("base").unwrap().revert_rule("settle"));
    assert_eq!(json!(play(&program)), inherited);

    program.detach("base").unwrap();
    assert_eq!(json!(play(&program)), inherited);
    put(&mut program, "defaults", "settle", paying(10));
    assert_eq!(json!(play(&program)), inherited);
}

#[test]
fn rejects_reference_cycles_undeclared_variables_and_invalid_expression_types() {
    let mut program = program(&["base", "parent", "child"]);
    program.modes.get_mut("parent").unwrap().parent = Some("child".into());
    program.modes.get_mut("child").unwrap().parent = Some("parent".into());
    assert_eq!(
        program.compile().unwrap_err(),
        InvalidProgram::InheritanceCycle
    );
    program.modes.get_mut("parent").unwrap().parent = None;
    for (from, to) in [("parent", "child"), ("child", "parent")] {
        put(
            &mut program,
            from,
            "enter",
            trigger(On::FeatureEnter, vec![], Control::Push(to.into())),
        );
    }
    assert_eq!(program.compile().unwrap_err(), InvalidProgram::PushCycle);
    program.modes.get_mut("child").unwrap().overrides.clear();
    for (value, error) in [
        (
            Expr::Read(Scope::Round, "unknown".into()),
            InvalidProgram::UnknownVariable,
        ),
        (amount(12), InvalidProgram::TypeMismatch),
        (
            (0..40).fold(counter(0), |left, _| binary(Binary::Add, left, counter(1))),
            InvalidProgram::Limit,
        ),
    ] {
        put(
            &mut program,
            "base",
            "start",
            trigger(
                On::RoundStart,
                vec![set(Scope::Round, value)],
                Control::Finish,
            ),
        );
        assert_eq!(program.compile().unwrap_err(), error);
    }
}

#[test]
fn runtime_rejects_bad_scope_uninitialized_reads_arithmetic_and_exhaustion() {
    let mut program = program(&["base"]);
    let snapshot = snapshot();
    for (action, error) in [
        (set(Scope::Spin, counter(1)), RoundError::InactiveScope),
        (
            set(Scope::Round, read(Scope::Round)),
            RoundError::Evaluation("unset mode variable"),
        ),
        (
            set(
                Scope::Round,
                binary(Binary::Add, counter(u32::MAX), counter(1)),
            ),
            RoundError::Evaluation("mode expression arithmetic out of range"),
        ),
    ] {
        put(
            &mut program,
            "base",
            "start",
            trigger(On::RoundStart, vec![action], Control::Finish),
        );
        assert_eq!(
            program
                .compile()
                .unwrap()
                .play(&snapshot, [0; 32], Rules::default())
                .unwrap_err(),
            error
        );
    }
    put(
        &mut program,
        "base",
        "start",
        trigger(On::RoundStart, vec![], Control::BeginSpin),
    );
    put(
        &mut program,
        "base",
        "loop",
        trigger(On::SpinStart, vec![], Control::BeginSpin),
    );
    let rules = Rules {
        step_limit: 3,
        ..Rules::default()
    };
    assert_eq!(
        program
            .compile()
            .unwrap()
            .play(&snapshot, [0; 32], rules)
            .unwrap_err(),
        RoundError::StepLimit
    );
    program
        .modes
        .get_mut("base")
        .unwrap()
        .overrides
        .remove("loop");
    assert_eq!(
        program
            .compile()
            .unwrap()
            .play(&snapshot, [0; 32], rules)
            .unwrap_err(),
        RoundError::Evaluation("missing mode control")
    );
}

#[test]
fn missing_control_aborts_before_applying_actions() {
    let mut program = program(&["base"]);
    let mut rule = trigger(On::RoundStart, vec![credit(5)], Control::Finish);
    rule.control = None;
    put(&mut program, "base", "credit", rule);
    let rules = Rules {
        cap: Some(Amount(5)),
        ..Rules::default()
    };

    assert_eq!(
        program
            .compile()
            .unwrap()
            .play(&snapshot(), [0; 32], rules)
            .unwrap_err(),
        RoundError::Evaluation("missing mode control")
    );
}

#[test]
fn mode_replay_metadata_identifies_evaluator_and_snapshot() {
    let snapshot = snapshot();
    let mut program = program(&["base"]);
    program.variables.clear();
    put(
        &mut program,
        "base",
        "finish",
        trigger(On::RoundStart, vec![], Control::Finish),
    );

    let ledger = json!(
        program
            .compile()
            .unwrap()
            .play(&snapshot, [0; 32], Rules::default())
            .unwrap()
    );
    assert_eq!(snapshot.snapshot().evaluator_version, 1);
    assert_eq!(ledger["version"], 1);
    assert_eq!(ledger["streamVersion"], 1);
    assert_eq!(ledger["evaluatorVersion"], 2);
    assert_eq!(
        ledger["snapshotId"],
        "ab696902f467ad16788538290b9f19e178c7d1cf2826660dc8aa22ead7500d1a"
    );
    assert_ne!(ledger["snapshotId"], snapshot.math_hash());
}

#[test]
fn mode_draws_reveal_through_the_seeded_driver_and_cap_stops_later_actions() {
    let mut program = program(&["base"]);
    let mut settle = trigger(
        On::GridRevealed,
        vec![
            credit(8),
            Action::Credit {
                id: "unreachable".into(),
                amount: amount(0),
            },
        ],
        Control::Finish,
    );
    settle.when = binary(Binary::Equal, Expr::RunningTotal, amount(0));
    put(&mut program, "base", "settle", settle);
    put(
        &mut program,
        "base",
        "start",
        trigger(On::RoundStart, vec![], Control::BeginSpin),
    );
    put(
        &mut program,
        "base",
        "spin",
        trigger(
            On::SpinStart,
            vec![Action::Draw {
                id: "reel".into(),
                bound: NonZeroU32::new(2).unwrap(),
            }],
            Control::RevealLines(Box::new(std::array::from_fn(|_| {
                Expr::DrawValue("reel".into())
            }))),
        ),
    );
    let compiled = program.compile().unwrap();
    let rules = Rules {
        cap: Some(Amount(5)),
        ..Rules::default()
    };
    let snapshot = snapshot();
    let round = compiled.play(&snapshot, [0; 32], rules).unwrap();
    let ledger = json!(&round);
    assert_eq!(ledger["events"][2]["payload"]["value"], 0);
    assert_eq!(
        ledger["events"][3]["payload"]["stops"],
        json!([0, 0, 0, 0, 0])
    );
    assert_eq!(ledger["events"][5]["payload"]["reason"], "hard-cap");
    assert_eq!(round.total(), Amount(5).into());
    assert_eq!(
        ledger,
        json!(compiled.play(&snapshot, [0; 32], rules).unwrap())
    );
}
