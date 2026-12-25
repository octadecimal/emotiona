use super::{
    super::{Output, Receipt, account_context, authorized, execute, update_content, with_receipt},
    *,
};
use crate::{
    Auth, Clock,
    auth::CurrentAccount,
    games::protocol::{Audience, Operation, Visibility},
};
use serde_json::json;
use std::{
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, UNIX_EPOCH},
};

const OWNER: &str = "owner";
const RUN: &str = "11111111-1111-4111-8111-111111111111";
const SECOND_RUN: &str = "22222222-2222-4222-8222-222222222222";

struct Fixture {
    _dir: tempfile::TempDir,
    auth: Auth,
    owner: CurrentAccount,
    context: String,
    game: String,
    elapsed: Arc<AtomicU64>,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let elapsed = Arc::new(AtomicU64::new(0));
        let test_clock = elapsed.clone();
        let clock = Clock::new(move || {
            UNIX_EPOCH + Duration::from_secs(1_700_000_000 + test_clock.load(Ordering::SeqCst))
        });
        let auth = Auth::open(dir.path()).unwrap().with_clock(clock);
        auth.create_member(OWNER, "test").unwrap();
        let owner = signed_in(&auth, OWNER);
        let context = account_context(&auth, &owner).unwrap();
        let Output::Saved(created) = execute(
            &auth,
            &owner,
            &context,
            Operation::prepare(Operation::Create {
                operation_id: "create".into(),
                title: "Test workspace".into(),
                visibility: Visibility::Public,
            })
            .ok()
            .unwrap(),
        )
        .unwrap() else {
            panic!("create did not return a receipt")
        };
        Self {
            _dir: dir,
            auth,
            owner,
            context,
            game: created.game_id,
            elapsed,
        }
    }

    fn operation(&self, operation: Operation) -> Result<Output> {
        execute(
            &self.auth,
            &self.owner,
            &self.context,
            Operation::prepare(operation).ok().unwrap(),
        )
    }

    fn set_visibility(
        &self,
        operation_id: &str,
        revision: i64,
        content: Option<i64>,
        visibility: Visibility,
    ) {
        self.operation(Operation::SetVisibility {
            operation_id: operation_id.into(),
            game_id: self.game.clone(),
            expected_visibility_revision: revision,
            expected_content_revision: content,
            visibility,
        })
        .unwrap();
    }

    fn write(
        &self,
        run_id: &str,
        operation_id: &str,
        revision: i64,
        audience: Audience,
        change: VerifiedChange<'_>,
    ) -> Result<Receipt> {
        let (append, values) = match change {
            VerifiedChange::Append {
                spec,
                source_run_id,
                result,
            } => (
                Some(Append {
                    origin: "generated",
                    source_run_id: source_run_id.map(str::to_owned),
                    spec: bounded_json(spec, MAX_SPEC_BYTES)?,
                    kind: "pool",
                    model: RunModel::Fixed,
                }),
                result,
            ),
            VerifiedChange::Edit(result) => (None, result),
        };
        let record = Record::new(
            append,
            "synthetic-fingerprint".into(),
            values.swaps,
            values.evidence,
            values.summary,
        )?;
        let member = self.owner.account_id;
        let digest = Sha256::digest(operation_id).into();
        authorized(
            &self.auth,
            &self.owner,
            Some(&self.context),
            true,
            |tx, now| {
                with_receipt(tx, member, operation_id, &digest, || {
                    let mut game = super::super::verified::check_write(
                        tx, member, &self.game, revision, audience,
                    )?;
                    record.store(tx, &self.game, run_id)?;
                    update_content(tx, &mut game, now, true)?;
                    Ok(Receipt::new(&game))
                })
            },
        )
    }

    fn run(&self, run_id: &str, revision: i64) -> Result<RunDetail> {
        authorized(
            &self.auth,
            &self.owner,
            Some(&self.context),
            false,
            |tx, _| {
                detail(
                    tx,
                    self.owner.account_id,
                    &self.game,
                    run_id,
                    Some(revision),
                )
            },
        )
    }
}

enum VerifiedChange<'a> {
    Append {
        spec: &'a Value,
        source_run_id: Option<&'a str>,
        result: VerifiedResult<'a>,
    },
    Edit(VerifiedResult<'a>),
}

struct VerifiedResult<'a> {
    swaps: &'a Value,
    evidence: &'a Value,
    summary: &'a Value,
}

fn signed_in(auth: &Auth, name: &str) -> CurrentAccount {
    let session = auth.sign_in(name, "test", "test-client").unwrap();
    auth.authenticate(&session.token).unwrap().unwrap()
}

fn audience(visibility: Visibility, visibility_revision: i64) -> Audience {
    Audience {
        visibility,
        visibility_revision,
    }
}

fn append<'a>(
    spec: &'a Value,
    source_run_id: Option<&'a str>,
    result: VerifiedResult<'a>,
) -> VerifiedChange<'a> {
    VerifiedChange::Append {
        source_run_id,
        spec,
        result,
    }
}

fn record<'a>(swaps: &'a Value, evidence: &'a Value, summary: &'a Value) -> VerifiedResult<'a> {
    VerifiedResult {
        swaps,
        evidence,
        summary,
    }
}

#[test]
fn verified_run_writes_check_audience_even_after_visibility_cycles() {
    let fixture = Fixture::new();
    let spec = json!({"seed":42});
    let swaps = json!([]);
    let evidence = json!({"digest":"synthetic"});
    let summary = json!({"retained":1});
    let create = || append(&spec, None, record(&swaps, &evidence, &summary));
    fixture.set_visibility("hide", 1, None, Visibility::Private);
    let stale = fixture.write(RUN, "append", 1, audience(Visibility::Public, 1), create());
    assert!(
        matches!(stale, Err(StoreError::Audience(current)) if current == audience(Visibility::Private, 2))
    );
    fixture.set_visibility("show", 2, Some(1), Visibility::Public);
    let cycled = fixture.write(RUN, "append", 1, audience(Visibility::Public, 1), create());
    assert!(
        matches!(cycled, Err(StoreError::Audience(current)) if current == audience(Visibility::Public, 3))
    );
    let first = fixture
        .write(RUN, "append", 1, audience(Visibility::Public, 3), create())
        .unwrap();
    assert_eq!(first.content_revision, 2);
    fixture.set_visibility("hide-again", 3, None, Visibility::Private);
    let late_retry = fixture
        .write(RUN, "append", 1, audience(Visibility::Public, 3), create())
        .unwrap();
    assert_eq!(late_retry.content_revision, 2);
    assert_eq!(late_retry.visibility, Visibility::Public);
    let stale_edit = fixture.write(
        RUN,
        "edit",
        2,
        audience(Visibility::Public, 3),
        VerifiedChange::Edit(record(&swaps, &evidence, &summary)),
    );
    assert!(
        matches!(stale_edit, Err(StoreError::Audience(current)) if current == audience(Visibility::Private, 4))
    );
    let private_edit = fixture
        .write(
            RUN,
            "edit",
            2,
            audience(Visibility::Private, 4),
            VerifiedChange::Edit(record(&swaps, &evidence, &summary)),
        )
        .unwrap();
    assert_eq!(private_edit.content_revision, 3);
    let db = fixture.auth.db();
    let (visibility, public_revision, selected): (String, i64, String) = db
        .query_row(
            "SELECT g.visibility, g.public_revision, w.selected_run_id FROM workspace_games g
         JOIN workspace_working w ON w.game_id = g.id WHERE g.id = ?1",
            [&fixture.game],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(
        (visibility.as_str(), public_revision, selected.as_str()),
        ("private", 1, RUN)
    );
}

#[test]
fn run_mutations_preserve_immutable_inputs_and_reject_oversized_records_and_invalid_links() {
    let fixture = Fixture::new();
    let spec = json!({"seed":42});
    let swaps = json!(
        (0..1_000)
            .map(|i| json!({
                "retainedSeed": u32::MAX - i, "replacementSeed": u32::MAX - i - 1_000,
            }))
            .collect::<Vec<_>>()
    );
    let evidence = json!({"digest":"synthetic"});
    let max_summary = json!({"x":"a".repeat(MAX_SUMMARY_BYTES - 8)});
    let oversized = json!({"x":"a".repeat(MAX_SUMMARY_BYTES - 7)});
    let public = audience(Visibility::Public, 1);
    assert!(matches!(
        fixture.write(
            RUN,
            "append",
            1,
            public,
            append(&spec, None, record(&swaps, &evidence, &oversized)),
        ),
        Err(StoreError::Limit)
    ));
    assert!(matches!(
        fixture.write(
            RUN,
            "append",
            1,
            public,
            append(
                &spec,
                Some(SECOND_RUN),
                record(&swaps, &evidence, &max_summary)
            ),
        ),
        Err(StoreError::Missing)
    ));
    fixture
        .write(
            RUN,
            "append",
            1,
            public,
            append(&spec, None, record(&swaps, &evidence, &max_summary)),
        )
        .unwrap();
    assert!(matches!(
        fixture.write(
            RUN,
            "duplicate",
            2,
            public,
            append(&spec, None, record(&swaps, &evidence, &max_summary)),
        ),
        Err(StoreError::Invalid)
    ));
    let second = fixture
        .write(
            SECOND_RUN,
            "second",
            2,
            public,
            append(&spec, Some(RUN), record(&swaps, &evidence, &max_summary)),
        )
        .unwrap();
    assert_eq!(second.content_revision, 3);
    let empty_swaps = json!([]);
    fixture
        .write(
            RUN,
            "edit",
            3,
            public,
            VerifiedChange::Edit(record(&empty_swaps, &evidence, &max_summary)),
        )
        .unwrap();
    let output = fixture.run(RUN, 4).unwrap();
    let output: Value = serde_json::from_str(&serde_json::to_string(&output).unwrap()).unwrap();
    assert_eq!(output["spec"], spec);
    assert_eq!(output["swaps"], json!([]));
    assert_eq!(output["summary"], max_summary);
    let output = fixture
        .operation(Operation::Runs {
            game_id: fixture.game.clone(),
            limit: 1,
            after_ordinal: None,
            expected_revision: None,
        })
        .unwrap();
    let output: Value = serde_json::from_str(&serde_json::to_string(&output).unwrap()).unwrap();
    assert_eq!(output["runs"][0]["ordinal"], 1);
    assert_eq!(output["nextOrdinal"], 1);
    let output = fixture
        .operation(Operation::Runs {
            game_id: fixture.game.clone(),
            limit: 1,
            after_ordinal: Some(1),
            expected_revision: Some(4),
        })
        .unwrap();
    let output: Value = serde_json::from_str(&serde_json::to_string(&output).unwrap()).unwrap();
    assert_eq!(output["runs"][0]["sourceRunId"], RUN);
    assert_eq!(output["runs"][0]["runId"], SECOND_RUN);
    assert!(output["nextOrdinal"].is_null());
}

#[test]
fn transaction_rechecks_the_exact_session_after_guard_lookup() {
    let fixture = Fixture::new();
    let another = signed_in(&fixture.auth, OWNER);
    fixture.auth.sign_out(&fixture.owner.token_hash).unwrap();
    let operation = || {
        Operation::prepare(Operation::Detail {
            game_id: fixture.game.clone(),
        })
        .ok()
        .unwrap()
    };
    assert!(matches!(
        execute(&fixture.auth, &fixture.owner, &fixture.context, operation()),
        Err(StoreError::Unauthenticated)
    ));
    assert!(execute(&fixture.auth, &another, &fixture.context, operation()).is_ok());
    fixture.elapsed.store(43_200, Ordering::SeqCst);
    assert!(matches!(
        execute(&fixture.auth, &another, &fixture.context, operation()),
        Err(StoreError::Unauthenticated)
    ));
}

#[test]
fn the_run_limit_rejects_a_new_run_without_replacing_existing_runs() {
    const OVERFLOW: &str = "33333333-3333-4333-8333-333333333333";
    let fixture = Fixture::new();
    let spec = json!({"seed":42});
    let swaps = json!([]);
    let evidence = json!({"digest":"synthetic"});
    let summary = json!({"retained":1});
    let create = || append(&spec, None, record(&swaps, &evidence, &summary));
    let public = audience(Visibility::Public, 1);
    fixture.write(RUN, "first", 1, public, create()).unwrap();
    fixture
        .auth
        .db()
        .execute(
            "UPDATE workspace_runs SET ordinal = 4095 WHERE game_id = ?1 AND id = ?2",
            (&fixture.game, RUN),
        )
        .unwrap();

    fixture
        .write(SECOND_RUN, "last", 2, public, create())
        .unwrap();
    assert!(matches!(
        fixture.write(OVERFLOW, "overflow", 3, public, create()),
        Err(StoreError::Limit)
    ));
    let db = fixture.auth.db();
    let mut statement = db
        .prepare("SELECT id, ordinal FROM workspace_runs WHERE game_id = ?1 ORDER BY ordinal")
        .unwrap();
    let runs: Vec<(String, i64)> = statement
        .query_map([&fixture.game], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(
        runs,
        [(RUN.to_owned(), 4_095), (SECOND_RUN.to_owned(), 4_096)]
    );
    let (revision, selection): (i64, String) = db
        .query_row(
            "SELECT g.content_revision, w.selected_run_id FROM workspace_games g
         JOIN workspace_working w ON w.game_id = g.id WHERE g.id = ?1",
            [&fixture.game],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!((revision, selection.as_str()), (3, SECOND_RUN));
}
