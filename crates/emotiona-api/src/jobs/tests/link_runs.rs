//! Linking the runs made before a game's first save.

use serde_json::{Value, json};

use super::super::{history, retention::RETENTION_SECONDS, worker};
use super::{START, Store, account, api_call, generation_submission, id, optimizer_submission};

const GAME: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_GAME: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FOREIGN_GAME: &str = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

struct Site {
    store: Store,
    router: axum::Router,
    owner: i64,
    cookie: String,
    context: Value,
    operations: std::cell::Cell<usize>,
}

impl Site {
    async fn new() -> Self {
        let store = Store::new();
        store.auth.create_member("other", "test").unwrap();
        let owner = store.owner("a");
        for (game, owner) in [
            (GAME, owner),
            (OTHER_GAME, owner),
            (FOREIGN_GAME, store.owner("other")),
        ] {
            let db = store.auth.db();
            db.execute(
                "INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at)
                 VALUES (?1, ?2, 'Game', 'private', ?3, ?3)",
                (game, owner, START),
            )
            .unwrap();
            db.execute(
                "INSERT INTO workspace_working (game_id, active_model, view)
                 VALUES (?1, 'solar-ridge', 'targets')",
                [game],
            )
            .unwrap();
        }
        let router = crate::app_with_checkpoints(
            crate::Config::new(store.auth.clone()),
            std::sync::Arc::new(super::super::Checkpoints::default()),
        )
        .unwrap();
        let cookie = Self::cookie(&store, "a");
        let (_, context) = api_call(&router, &cookie, "GET", "/api/games", None).await;
        Self {
            store,
            router,
            owner,
            cookie,
            context: context["context"].clone(),
            operations: std::cell::Cell::new(0),
        }
    }

    fn cookie(store: &Store, name: &str) -> String {
        let session = store.auth.sign_in(name, "test", "127.0.0.1").unwrap();
        format!("__Host-emotiona_session={}", session.token)
    }

    async fn game(&self, mut operation: Value) -> (u16, Value) {
        if operation["operationId"].is_null() {
            self.operations.set(self.operations.get() + 1);
            operation["operationId"] = json!(format!("op-{}", self.operations.get()));
        }
        let request = json!({"version": 1, "context": self.context, "operation": operation});
        api_call(
            &self.router,
            &self.cookie,
            "POST",
            "/api/games",
            Some(request),
        )
        .await
    }

    async fn link(&self, game: &str, runs: &[String]) -> (u16, Value) {
        self.game(json!({"type": "linkRuns", "gameId": game, "runIds": runs}))
            .await
    }

    /// What linking reported for each run, in the order asked.
    async fn linked(&self, game: &str, runs: &[String]) -> Vec<String> {
        let (status, receipt) = self.link(game, runs).await;
        assert_eq!(status, 200, "{receipt}");
        assert_eq!(receipt["gameId"], game);
        let rows = receipt["runs"].as_array().unwrap();
        assert_eq!(
            rows.iter().map(|row| &row["runId"]).collect::<Vec<_>>(),
            runs.iter().collect::<Vec<_>>()
        );
        rows.iter()
            .map(|row| row["result"].as_str().unwrap().to_owned())
            .collect()
    }

    async fn post(&self, path: &str, body: Value) -> (u16, Value) {
        api_call(&self.router, &self.cookie, "POST", path, Some(body)).await
    }

    async fn submit(&self, body: Value) {
        let (status, body) = self.post("/api/generation/jobs", body).await;
        assert_eq!(status, 202, "{body}");
    }

    async fn finish(&self, run: usize) {
        self.submit(generation_submission(&id(run), None)).await;
        worker::tick(&self.store.auth, false, || true).unwrap();
    }

    fn sql(&self, statement: &str, run: usize) {
        self.store
            .auth
            .db()
            .execute(statement, (self.owner, id(run)))
            .unwrap();
    }

    fn game_of(&self, run: usize) -> Option<String> {
        self.store
            .auth
            .db()
            .query_row(
                "SELECT game_id FROM generation_jobs WHERE owner = ?1 AND id = ?2",
                (self.owner, id(run)),
                |row| row.get(0),
            )
            .unwrap()
    }

    fn history(&self) -> Value {
        let account = account(&self.store.auth);
        serde_json::to_value(history::list(&self.store.auth, &account).unwrap()).unwrap()
    }
}

#[tokio::test]
async fn links_only_the_callers_own_live_unassigned_generation_runs() {
    let site = Site::new().await;
    for run in [1, 2, 3, 4, 5, 6, 7, 8] {
        site.finish(run).await;
    }
    site.sql(
        "UPDATE generation_jobs SET purged = 1 WHERE owner = ?1 AND id = ?2",
        2,
    );
    // Expired but not yet collected, then the same with a bookmark.
    for run in [3, 4] {
        site.sql(
            "UPDATE generation_jobs SET expires_at = 1 WHERE owner = ?1 AND id = ?2",
            run,
        );
    }
    site.sql("INSERT INTO generation_bookmarks VALUES (?1, ?2)", 4);
    // A saved revision stands in the frozen input, whichever game it names.
    for (run, game) in [(5, GAME), (6, OTHER_GAME)] {
        site.sql(
            &format!(
                "UPDATE generation_artifacts
                 SET bytes = CAST(json_set(CAST(bytes AS TEXT), '$.revision',
                     json('{{\"gameId\":\"{game}\"}}')) AS BLOB)
                 WHERE owner = ?1 AND job_id = ?2 AND kind = 'input'"
            ),
            run,
        );
    }
    site.sql(
        &format!(
            "UPDATE generation_jobs SET game_id = '{OTHER_GAME}' WHERE owner = ?1 AND id = ?2"
        ),
        7,
    );
    site.sql(
        "UPDATE generation_jobs SET driver = NULL WHERE owner = ?1 AND id = ?2",
        8,
    );
    site.submit(optimizer_submission(&id(9), None)).await;
    site.submit(generation_submission(&id(10), Some(true)))
        .await;
    // The caller's own optimizer job that already names this game.
    let mut optimize = optimizer_submission(&id(11), None);
    optimize["gameId"] = json!(GAME);
    site.submit(optimize).await;
    // Only another account has run 12, and nobody has 13.
    let mut foreign = generation_submission(&id(12), None);
    foreign["owner"] = json!("other");
    let other = Site::cookie(&site.store, "other");
    let (status, _) = api_call(
        &site.router,
        &other,
        "POST",
        "/api/generation/jobs",
        Some(foreign),
    )
    .await;
    assert_eq!(status, 202);
    // Still queued.
    site.submit(generation_submission(&id(14), None)).await;

    let before = site.history();
    let runs: Vec<_> = (1..=14).map(id).collect();
    let results = site.linked(GAME, &runs).await;
    let expected = [
        (1, "linked"),
        (2, "refused"),
        (3, "refused"),
        (4, "linked"),
        (5, "refused"),
        (6, "refused"),
        (7, "refused"),
        (8, "refused"),
        (9, "refused"),
        (10, "refused"),
        (11, "refused"),
        (12, "notFound"),
        (13, "notFound"),
        (14, "linked"),
    ];
    for ((run, expected), actual) in expected.into_iter().zip(&results) {
        assert_eq!(actual, expected, "run {run}");
    }
    for run in [1, 4, 14] {
        assert_eq!(site.game_of(run).as_deref(), Some(GAME));
    }
    for run in [2, 3, 5, 6, 8, 9, 10] {
        assert_eq!(site.game_of(run), None, "run {run}");
    }
    assert_eq!(site.game_of(7).as_deref(), Some(OTHER_GAME));
    let foreign: Option<String> = site
        .store
        .auth
        .db()
        .query_row(
            "SELECT game_id FROM generation_jobs WHERE owner <> ?1 AND id = ?2",
            (site.owner, id(12)),
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(foreign, None);

    // Quota, expiry and bookmarks stay as they were.
    let mut after = site.history();
    for row in after["runs"].as_array_mut().unwrap() {
        if [id(1), id(4), id(14)].iter().any(|run| row["id"] == **run) {
            assert_eq!(row["gameId"], GAME);
            row["gameId"] = Value::Null;
        }
    }
    assert_eq!(after, before);
}

#[tokio::test]
async fn an_expired_summary_is_refused_unless_this_game_already_had_it() {
    let site = Site::new().await;
    site.finish(1).await;
    site.finish(2).await;
    assert_eq!(site.linked(GAME, &[id(1)]).await, ["linked"]);
    site.store.advance(RETENTION_SECONDS);
    worker::tick(&site.store.auth, false, || true).unwrap();
    let site = Site {
        cookie: Site::cookie(&site.store, "a"),
        ..site
    };
    assert_eq!(
        site.linked(GAME, &[id(1), id(2)]).await,
        ["linked", "refused"]
    );
    assert_eq!(site.linked(OTHER_GAME, &[id(1)]).await, ["refused"]);
}

#[tokio::test]
async fn linking_repeats_safely_and_never_moves_a_run() {
    let site = Site::new().await;
    site.finish(1).await;
    let request =
        json!({"type": "linkRuns", "operationId": "first", "gameId": GAME, "runIds": [id(1)]});
    let first = site.game(request.clone()).await;
    assert_eq!(first.0, 200, "{}", first.1);
    assert_eq!(site.game(request.clone()).await, first);
    // The same operation ID cannot stand for different runs.
    let mut changed = request;
    changed["runIds"] = json!([id(2)]);
    let (status, body) = site.game(changed).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "operation_id_reused");

    assert_eq!(site.linked(GAME, &[id(1)]).await, ["linked"]);
    assert_eq!(site.linked(OTHER_GAME, &[id(1)]).await, ["refused"]);
    assert_eq!(site.game_of(1).as_deref(), Some(GAME));
}

#[tokio::test]
async fn a_paused_search_is_linked_and_finishes_in_its_game() {
    let site = Site::new().await;
    site.submit(generation_submission(&id(1), None)).await;
    let change = |action: &str| format!("/api/generation/jobs/{}/{action}", id(1));
    let (status, paused) = site.post(&change("pause"), json!({"owner": "a"})).await;
    assert_eq!((status, &paused["state"]), (200, &json!("paused")));

    assert_eq!(site.linked(GAME, &[id(1)]).await, ["linked"]);
    assert_eq!(site.history()["runs"][0]["state"], "paused");

    let (status, resumed) = site.post(&change("resume"), json!({"owner": "a"})).await;
    assert_eq!(status, 200, "{resumed}");
    worker::tick(&site.store.auth, false, || true).unwrap();
    let run = &site.history()["runs"][0];
    assert_eq!(
        (&run["state"], &run["gameId"]),
        (&json!("succeeded"), &json!(GAME))
    );
}

#[tokio::test]
async fn linking_needs_an_owned_active_game_and_at_most_64_distinct_runs() {
    let site = Site::new().await;
    site.finish(1).await;
    let runs: Vec<_> = (1..=65).map(id).collect();
    let invalid = [
        runs.clone(),
        vec![],
        vec![id(1), id(1)],
        vec!["1".into()],
        vec![id(1).to_uppercase().replace('0', "A")],
    ];
    for runs in invalid {
        let (status, body) = site.link(GAME, &runs).await;
        assert_eq!(status, 400, "{runs:?}");
        assert_eq!(body["error"]["code"], "invalid_game_request");
    }
    for game in [FOREIGN_GAME, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"] {
        let (status, body) = site.link(game, &[id(1)]).await;
        assert_eq!(status, 404);
        assert_eq!(body["error"]["code"], "game_not_found");
    }
    let (status, _) = site
        .game(json!({"type": "setArchived", "gameId": GAME, "archived": true}))
        .await;
    assert_eq!(status, 200);
    let (status, body) = site.link(GAME, &[id(1)]).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "game_archived");
    assert_eq!(site.game_of(1), None);

    // A public game still takes only its owner's runs.
    site.store
        .auth
        .db()
        .execute(
            "UPDATE workspace_games SET visibility = 'public' WHERE id = ?1",
            [FOREIGN_GAME],
        )
        .unwrap();
    assert_eq!(site.link(FOREIGN_GAME, &[id(1)]).await.0, 404);

    let results = site.linked(OTHER_GAME, &runs[..64]).await;
    assert_eq!(results[0], "linked");
    assert!(results[1..].iter().all(|result| result == "notFound"));
}

#[tokio::test]
async fn a_resent_search_returns_its_run_after_it_was_linked() {
    let site = Site::new().await;
    site.finish(1).await;
    let extend = format!("/api/generation/jobs/{}/extend", id(1));
    let follow = json!({"owner": "a", "id": id(2), "seedBudget": 8});
    assert_eq!(site.post(&extend, follow.clone()).await.0, 202);
    // The follow-up can be linked while its source is not.
    assert_eq!(site.linked(GAME, &[id(2)]).await, ["linked"]);
    let (status, body) = site.post(&extend, follow).await;
    assert_eq!((status, &body["id"]), (202, &json!(id(2))), "{body}");

    assert_eq!(site.linked(GAME, &[id(1)]).await, ["linked"]);
    let resend = generation_submission(&id(1), None);
    let (status, body) = site.post("/api/generation/jobs", resend.clone()).await;
    assert_eq!((status, &body["id"]), (202, &json!(id(1))), "{body}");
    assert_eq!(site.game_of(1).as_deref(), Some(GAME));

    let mut elsewhere = resend.clone();
    elsewhere["gameId"] = json!(OTHER_GAME);
    let (status, body) = site.post("/api/generation/jobs", elsewhere).await;
    assert_eq!(status, 409);
    assert_eq!(body["error"]["code"], "job_conflict");
    // Different settings are still a different search.
    let mut changed = resend;
    changed["settings"]["seedBudget"] = json!(3);
    changed["settings"]["maxRetained"] = json!(3);
    assert_eq!(site.post("/api/generation/jobs", changed).await.0, 409);

    // A follow-up made after linking inherits the game.
    let follow = json!({"owner": "a", "id": id(3), "seedBudget": 16});
    assert_eq!(site.post(&extend, follow).await.0, 202);
    assert_eq!(site.game_of(3).as_deref(), Some(GAME));
}

#[tokio::test]
async fn deleting_the_game_deletes_its_linked_runs_bookmarks_and_packages() {
    let site = Site::new().await;
    site.finish(1).await;
    site.finish(2).await;
    for run in [1, 2] {
        site.sql("INSERT INTO generation_bookmarks VALUES (?1, ?2)", run);
        site.sql(
            "INSERT INTO artifact_reservations (owner, key, bytes, expires_at)
             VALUES (?1, 'package-' || ?2, 2, 1900000000)",
            run,
        );
        site.sql(
            "INSERT INTO export_packages
             (owner, id, run, reservation_key, kind, input_digest, result_digest, state, bytes, sha256, binding)
             VALUES (?1, 'p-' || ?2, ?2, 'package-' || ?2, 'development', 'i', 'r', 'released', X'0102', 's', 'b')",
            run,
        );
    }
    assert_eq!(site.linked(GAME, &[id(1)]).await, ["linked"]);
    let (status, receipt) = site
        .game(json!({"type": "deleteGame", "gameId": GAME}))
        .await;
    assert_eq!(status, 200, "{receipt}");
    assert_eq!(receipt["reclaimedJobs"], 1);
    assert_eq!(receipt["reclaimedExports"], 1);
    let history = site.history();
    let runs = history["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0]["id"], id(2));
    assert_eq!(runs[0]["bookmarked"], true);
    for table in [
        "generation_bookmarks",
        "artifact_reservations",
        "export_packages",
    ] {
        let rows: i64 = site
            .store
            .auth
            .db()
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(rows, 1, "{table}");
    }
    // A late attempt finds no game to link to.
    assert_eq!(site.link(GAME, &[id(2)]).await.0, 404);
}
