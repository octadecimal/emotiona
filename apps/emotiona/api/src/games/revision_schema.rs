use crate::AuthError;
use rusqlite::{OptionalExtension as _, Transaction};

const VERSION: i64 = 1;

const SCHEMA: &str = "
CREATE TABLE workspace_revision_schema (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    version INTEGER NOT NULL
);
INSERT INTO workspace_revision_schema VALUES (1, 1);

CREATE TABLE workspace_versioned_drafts (
    game_id TEXT PRIMARY KEY NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    definition TEXT NOT NULL,
    dependencies TEXT
);

CREATE TABLE workspace_revision_math (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    canonical TEXT NOT NULL,
    PRIMARY KEY (game_id, hash)
);

CREATE TABLE workspace_revision_definitions (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    definition TEXT NOT NULL,
    PRIMARY KEY (game_id, hash)
);

CREATE TABLE workspace_named_revisions (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    parent_id TEXT,
    name TEXT NOT NULL,
    draft_version INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    definition_hash TEXT NOT NULL,
    math_hash TEXT NOT NULL,
    dependencies TEXT NOT NULL,
    PRIMARY KEY (game_id, id),
    UNIQUE (game_id, ordinal),
    FOREIGN KEY (game_id, parent_id) REFERENCES workspace_named_revisions(game_id, id),
    FOREIGN KEY (game_id, math_hash) REFERENCES workspace_revision_math(game_id, hash),
    FOREIGN KEY (game_id, definition_hash) REFERENCES workspace_revision_definitions(game_id, hash)
);

CREATE TABLE workspace_revision_shares (
    game_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    audience_revision INTEGER,
    PRIMARY KEY (game_id, revision_id),
    FOREIGN KEY (game_id, revision_id) REFERENCES workspace_named_revisions(game_id, id) ON DELETE CASCADE
);

CREATE TABLE workspace_revision_operations (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    digest BLOB NOT NULL,
    receipt TEXT NOT NULL,
    PRIMARY KEY (account_id, game_id, operation_id)
);
";

pub(super) fn migrate(tx: &Transaction<'_>) -> Result<(), AuthError> {
    let exists: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'workspace_revision_schema')",
        [],
        |row| row.get(0),
    )?;
    if exists {
        let version: Option<i64> = tx
            .query_row(
                "SELECT version FROM workspace_revision_schema WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if version != Some(VERSION) {
            return Err(AuthError::Storage(format!(
                "unsupported workspace revision version {version:?}"
            )));
        }
    } else {
        tx.execute_batch(SCHEMA)?;
    }
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS workspace_draft_editor (
            game_id TEXT PRIMARY KEY NOT NULL REFERENCES workspace_versioned_drafts(game_id) ON DELETE CASCADE,
            source TEXT NOT NULL
         ) STRICT;
         CREATE TABLE IF NOT EXISTS workspace_revision_editor (
            game_id TEXT NOT NULL,
            revision_id TEXT NOT NULL,
            source TEXT NOT NULL,
            PRIMARY KEY (game_id, revision_id),
            FOREIGN KEY (game_id, revision_id)
                REFERENCES workspace_named_revisions(game_id, id) ON DELETE CASCADE
         ) STRICT;
         CREATE TABLE IF NOT EXISTS workspace_studio_templates (
            account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            id TEXT NOT NULL,
            title TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            digest BLOB NOT NULL,
            definition TEXT NOT NULL,
            editor TEXT NOT NULL,
            dependencies TEXT NOT NULL,
            origin TEXT NOT NULL,
            PRIMARY KEY (account_id, id)
         ) STRICT;
         CREATE TABLE IF NOT EXISTS workspace_studio_origins (
            game_id TEXT PRIMARY KEY NOT NULL REFERENCES workspace_versioned_drafts(game_id) ON DELETE CASCADE,
            origin TEXT NOT NULL
         ) STRICT;
         CREATE TRIGGER IF NOT EXISTS invalidate_draft_editor_after_update
         AFTER UPDATE OF version, definition ON workspace_versioned_drafts
         BEGIN
             DELETE FROM workspace_draft_editor WHERE game_id = old.game_id;
         END;
         CREATE TABLE IF NOT EXISTS workspace_revision_share_owners (
            game_id TEXT NOT NULL,
            revision_id TEXT NOT NULL,
            PRIMARY KEY (game_id, revision_id),
            FOREIGN KEY (game_id, revision_id)
                REFERENCES workspace_revision_shares(game_id, revision_id) ON DELETE CASCADE
         ) STRICT;
         CREATE TRIGGER IF NOT EXISTS clear_share_owner_after_update
         AFTER UPDATE OF version, audience_revision ON workspace_revision_shares
         BEGIN
             DELETE FROM workspace_revision_share_owners
             WHERE game_id = old.game_id AND revision_id = old.revision_id;
         END;",
    )?;
    Ok(())
}
