use crate::AuthError;
use rusqlite::{Connection, OptionalExtension as _, Transaction, TransactionBehavior};

const VERSION: i64 = 1;

// The account user_version belongs to account migrations. Older account binaries
// can continue to manage accounts and sessions without touching workspace rows.
const SCHEMA: &str = "
CREATE TABLE workspace_schema (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    version INTEGER NOT NULL
);
INSERT INTO workspace_schema VALUES (1, 1);
CREATE TABLE workspace_contexts (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    context TEXT NOT NULL UNIQUE
);
CREATE TABLE workspace_games (
    id TEXT PRIMARY KEY NOT NULL,
    owner_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
    content_revision INTEGER NOT NULL DEFAULT 1 CHECK (content_revision > 0),
    visibility_revision INTEGER NOT NULL DEFAULT 1 CHECK (visibility_revision > 0),
    created_at INTEGER NOT NULL,
    saved_at INTEGER NOT NULL,
    public_revision INTEGER NOT NULL DEFAULT 0 CHECK (public_revision >= 0),
    public_changed_at INTEGER
);
CREATE INDEX workspace_games_owner ON workspace_games(owner_id, created_at DESC, id DESC);
CREATE INDEX workspace_games_public ON workspace_games(public_changed_at DESC, id DESC)
    WHERE visibility = 'public' AND public_changed_at IS NOT NULL;
CREATE TABLE workspace_runs (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal > 0),
    origin TEXT NOT NULL,
    source_id TEXT,
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    engine_version INTEGER NOT NULL CHECK (engine_version > 0),
    kind TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    spec TEXT NOT NULL,
    swaps TEXT NOT NULL,
    evidence TEXT NOT NULL,
    summary TEXT NOT NULL,
    PRIMARY KEY (game_id, id),
    UNIQUE (game_id, ordinal),
    FOREIGN KEY (game_id, source_id) REFERENCES workspace_runs(game_id, id),
    CHECK (source_id IS NULL OR source_id <> id)
);
CREATE INDEX workspace_runs_source ON workspace_runs(game_id, source_id);
CREATE TABLE workspace_working (
    game_id TEXT PRIMARY KEY NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    active_model TEXT NOT NULL,
    view TEXT NOT NULL CHECK (view IN ('targets', 'run')),
    selected_run_id TEXT,
    FOREIGN KEY (game_id, selected_run_id) REFERENCES workspace_runs(game_id, id),
    CHECK (view = 'targets' OR selected_run_id IS NOT NULL)
);
CREATE TABLE workspace_drafts (
    game_id TEXT NOT NULL REFERENCES workspace_working(game_id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    draft TEXT NOT NULL,
    PRIMARY KEY (game_id, model)
);
CREATE TABLE workspace_recent (
    member_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    opened_at INTEGER NOT NULL,
    opened_order INTEGER NOT NULL,
    selected_run_id TEXT,
    PRIMARY KEY (member_id, game_id),
    FOREIGN KEY (game_id, selected_run_id) REFERENCES workspace_runs(game_id, id)
);
CREATE INDEX workspace_recent_member ON workspace_recent(member_id, opened_order DESC);
CREATE INDEX workspace_recent_game ON workspace_recent(game_id, selected_run_id);
CREATE TABLE workspace_operations (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    digest BLOB NOT NULL,
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    content_revision INTEGER NOT NULL,
    visibility_revision INTEGER NOT NULL,
    visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
    PRIMARY KEY (account_id, operation_id)
);
CREATE INDEX workspace_operations_game ON workspace_operations(game_id);
";

pub(crate) fn migrate(connection: &mut Connection) -> Result<(), AuthError> {
    let tx = Transaction::new(connection, TransactionBehavior::Immediate)?;
    let has_workspace: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'workspace_schema')",
        [],
        |row| row.get(0),
    )?;
    if !has_workspace {
        tx.execute_batch(SCHEMA)?;
    } else {
        let version: Option<i64> = tx
            .query_row(
                "SELECT version FROM workspace_schema WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if version != Some(VERSION) {
            return Err(AuthError::Storage(format!(
                "unsupported workspace version {version:?}"
            )));
        }
    }
    tx.commit()?;
    Ok(())
}
