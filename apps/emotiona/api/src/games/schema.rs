use crate::AuthError;
use rusqlite::{Connection, OptionalExtension as _, Transaction, TransactionBehavior};

const VERSION: i64 = 1;
const HISTORY_VERSION: i64 = 1;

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
    public_changed_at INTEGER,
    archived_at INTEGER
);
CREATE INDEX workspace_games_owner ON workspace_games(owner_id, created_at DESC, id DESC);
CREATE INDEX workspace_games_public ON workspace_games(public_changed_at DESC, id DESC)
    WHERE visibility = 'public' AND public_changed_at IS NOT NULL AND archived_at IS NULL;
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

// A recovery base is the content revision the owner last acknowledged. Keep a
// baseline at migration and record only the rows changed at each later revision.
const HISTORY: &str = "
CREATE TABLE workspace_history_schema (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    version INTEGER NOT NULL
);
INSERT INTO workspace_history_schema VALUES (1, 1);
CREATE TABLE workspace_history_floor (
    game_id TEXT PRIMARY KEY REFERENCES workspace_games(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL
);
INSERT INTO workspace_history_floor SELECT id, content_revision FROM workspace_games;
CREATE TABLE workspace_history_revisions (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    PRIMARY KEY (game_id, revision)
);
INSERT INTO workspace_history_revisions SELECT id, content_revision FROM workspace_games;
CREATE TRIGGER workspace_game_baseline AFTER INSERT ON workspace_games BEGIN
    INSERT INTO workspace_history_floor VALUES (NEW.id, NEW.content_revision);
    INSERT INTO workspace_history_revisions VALUES (NEW.id, NEW.content_revision);
END;
CREATE TRIGGER workspace_game_revision AFTER UPDATE OF content_revision ON workspace_games
WHEN NEW.content_revision = OLD.content_revision + 1 BEGIN
    INSERT INTO workspace_history_revisions VALUES (NEW.id, NEW.content_revision);
END;

CREATE TABLE workspace_working_history (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    active_model TEXT NOT NULL,
    view TEXT NOT NULL,
    selected_run_id TEXT,
    PRIMARY KEY (game_id, revision)
);
INSERT INTO workspace_working_history
    SELECT w.game_id, g.content_revision, w.active_model, w.view, w.selected_run_id
    FROM workspace_working w JOIN workspace_games g ON g.id = w.game_id;
CREATE TRIGGER workspace_working_created AFTER INSERT ON workspace_working BEGIN
    INSERT INTO workspace_working_history
        SELECT NEW.game_id, content_revision, NEW.active_model, NEW.view, NEW.selected_run_id
        FROM workspace_games WHERE id = NEW.game_id;
END;
CREATE TRIGGER workspace_working_changed AFTER UPDATE ON workspace_working BEGIN
    INSERT INTO workspace_working_history
        SELECT NEW.game_id, content_revision + 1, NEW.active_model, NEW.view, NEW.selected_run_id
        FROM workspace_games WHERE id = NEW.game_id
        ON CONFLICT (game_id, revision) DO UPDATE SET
            active_model = excluded.active_model, view = excluded.view, selected_run_id = excluded.selected_run_id;
END;

CREATE TABLE workspace_draft_history (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    revision INTEGER NOT NULL,
    draft TEXT,
    PRIMARY KEY (game_id, model, revision)
);
INSERT INTO workspace_draft_history
    SELECT d.game_id, d.model, g.content_revision, d.draft
    FROM workspace_drafts d JOIN workspace_games g ON g.id = d.game_id;
CREATE TRIGGER workspace_draft_created AFTER INSERT ON workspace_drafts BEGIN
    INSERT INTO workspace_draft_history
        SELECT NEW.game_id, NEW.model, content_revision + 1, NEW.draft
        FROM workspace_games WHERE id = NEW.game_id
        ON CONFLICT (game_id, model, revision) DO UPDATE SET draft = excluded.draft;
END;
CREATE TRIGGER workspace_draft_changed AFTER UPDATE ON workspace_drafts BEGIN
    INSERT INTO workspace_draft_history
        SELECT NEW.game_id, NEW.model, content_revision + 1, NEW.draft
        FROM workspace_games WHERE id = NEW.game_id
        ON CONFLICT (game_id, model, revision) DO UPDATE SET draft = excluded.draft;
END;
CREATE TRIGGER workspace_draft_removed AFTER DELETE ON workspace_drafts BEGIN
    INSERT INTO workspace_draft_history
        SELECT OLD.game_id, OLD.model, content_revision + 1, NULL
        FROM workspace_games WHERE id = OLD.game_id
        ON CONFLICT (game_id, model, revision) DO UPDATE SET draft = NULL;
END;

CREATE TABLE workspace_run_history (
    game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    ordinal INTEGER NOT NULL,
    origin TEXT NOT NULL,
    source_id TEXT,
    schema_version INTEGER NOT NULL,
    engine_version INTEGER NOT NULL,
    kind TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    spec TEXT NOT NULL,
    swaps TEXT NOT NULL,
    evidence TEXT NOT NULL,
    summary TEXT NOT NULL,
    PRIMARY KEY (game_id, id, revision)
);
INSERT INTO workspace_run_history
    SELECT r.game_id, r.id, g.content_revision, r.ordinal, r.origin, r.source_id,
        r.schema_version, r.engine_version, r.kind, r.fingerprint, r.spec, r.swaps,
        r.evidence, r.summary
    FROM workspace_runs r JOIN workspace_games g ON g.id = r.game_id;
CREATE TRIGGER workspace_run_created AFTER INSERT ON workspace_runs BEGIN
    INSERT INTO workspace_run_history
        SELECT NEW.game_id, NEW.id, content_revision + 1, NEW.ordinal, NEW.origin, NEW.source_id,
            NEW.schema_version, NEW.engine_version, NEW.kind, NEW.fingerprint, NEW.spec,
            NEW.swaps, NEW.evidence, NEW.summary FROM workspace_games WHERE id = NEW.game_id;
END;
CREATE TRIGGER workspace_run_changed AFTER UPDATE ON workspace_runs BEGIN
    INSERT OR REPLACE INTO workspace_run_history
        SELECT NEW.game_id, NEW.id, content_revision + 1, NEW.ordinal, NEW.origin, NEW.source_id,
            NEW.schema_version, NEW.engine_version, NEW.kind, NEW.fingerprint, NEW.spec,
            NEW.swaps, NEW.evidence, NEW.summary FROM workspace_games WHERE id = NEW.game_id;
END;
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
    let has_history: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = 'workspace_history_schema')",
        [],
        |row| row.get(0),
    )?;
    if has_history {
        let version: Option<i64> = tx
            .query_row(
                "SELECT version FROM workspace_history_schema WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if version != Some(HISTORY_VERSION) {
            return Err(AuthError::Storage(format!(
                "unsupported workspace history version {version:?}"
            )));
        }
    } else {
        tx.execute_batch(HISTORY)?;
    }
    super::revision_schema::migrate(&tx)?;
    migrate_lifecycle(&tx)?;
    migrate_assets(&tx)?;
    tx.commit()?;
    Ok(())
}

fn migrate_assets(tx: &Transaction<'_>) -> Result<(), AuthError> {
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS workspace_game_assets (
             game_id TEXT NOT NULL REFERENCES workspace_games(id) ON DELETE CASCADE,
             asset_id TEXT NOT NULL,
             mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp', 'image/svg+xml')),
             width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 1024),
             height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 1024),
             bytes BLOB NOT NULL CHECK (length(bytes) BETWEEN 1 AND 262144),
             created_at INTEGER NOT NULL,
             PRIMARY KEY (game_id, asset_id)
         ) STRICT;
         CREATE TABLE IF NOT EXISTS workspace_template_assets (
             account_id INTEGER NOT NULL,
             template_id TEXT NOT NULL,
             asset_id TEXT NOT NULL,
             mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp', 'image/svg+xml')),
             width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 1024),
             height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 1024),
             bytes BLOB NOT NULL CHECK (length(bytes) BETWEEN 1 AND 262144),
             created_at INTEGER NOT NULL,
             PRIMARY KEY (account_id, template_id, asset_id),
             FOREIGN KEY (account_id, template_id)
                 REFERENCES workspace_studio_templates(account_id, id) ON DELETE CASCADE
         ) STRICT;",
    )?;
    Ok(())
}

fn migrate_lifecycle(tx: &Transaction<'_>) -> Result<(), AuthError> {
    let has_archived_at: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM pragma_table_info('workspace_games') WHERE name = 'archived_at')",
        [],
        |row| row.get(0),
    )?;
    if !has_archived_at {
        tx.execute_batch("ALTER TABLE workspace_games ADD COLUMN archived_at INTEGER;")?;
    }
    let public_index_sql: Option<String> = tx
        .query_row(
            "SELECT sql FROM sqlite_schema WHERE type = 'index' AND name = 'workspace_games_public'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if !public_index_sql
        .as_deref()
        .is_some_and(|sql| sql.contains("archived_at IS NULL"))
    {
        tx.execute_batch(
            "DROP INDEX IF EXISTS workspace_games_public;
             CREATE INDEX workspace_games_public ON workspace_games(public_changed_at DESC, id DESC)
                 WHERE visibility = 'public' AND public_changed_at IS NOT NULL AND archived_at IS NULL;",
        )?;
    }
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS workspace_games_owner_active
             ON workspace_games(owner_id, saved_at DESC, id DESC) WHERE archived_at IS NULL;
         CREATE INDEX IF NOT EXISTS workspace_games_owner_archived
             ON workspace_games(owner_id, archived_at DESC, id DESC) WHERE archived_at IS NOT NULL;
         CREATE TABLE IF NOT EXISTS workspace_lifecycle_operations (
             account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
             operation_id TEXT NOT NULL,
             digest BLOB NOT NULL,
             game_id TEXT NOT NULL,
             receipt TEXT NOT NULL,
             created_at INTEGER NOT NULL,
             PRIMARY KEY (account_id, operation_id)
         ) STRICT;
         CREATE INDEX IF NOT EXISTS workspace_lifecycle_operations_age
             ON workspace_lifecycle_operations(account_id, created_at DESC, operation_id DESC);",
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn legacy_connection() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"
            PRAGMA foreign_keys = ON;
            PRAGMA user_version = 17;
            CREATE TABLE accounts (id INTEGER PRIMARY KEY);
            INSERT INTO accounts VALUES (1);
        "#,
        )
        .unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute_batch(r#"
            INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at, content_revision)
                VALUES ('old', 1, 'Legacy game', 'private', 1, 1, 5);
            INSERT INTO workspace_working VALUES ('old', 'solar-ridge', 'targets', NULL);
            INSERT INTO workspace_drafts VALUES ('old', 'solar-ridge', '{"raw":"base"}');
        "#).unwrap();
        db
    }

    #[test]
    fn legacy_write_order_preserves_the_migration_baseline() {
        let mut db = legacy_connection();
        migrate(&mut db).unwrap();

        // The previous release writes records first and increments the
        // revision afterward, all in the same transaction.
        db.execute_batch(
            r#"
            BEGIN IMMEDIATE;
            UPDATE workspace_working SET active_model = 'alternate' WHERE game_id = 'old';
            INSERT INTO workspace_drafts VALUES ('old', 'solar-ridge', '{"raw":"updated"}')
                ON CONFLICT (game_id, model) DO UPDATE SET draft = excluded.draft;
            UPDATE workspace_games SET content_revision = content_revision + 1 WHERE id = 'old';
            COMMIT;
        "#,
        )
        .unwrap();
        migrate(&mut db).unwrap();

        let mut history = db
            .prepare(
                "
            SELECT d.revision, d.draft, w.active_model FROM workspace_draft_history d
            JOIN workspace_working_history w USING (game_id, revision)
            WHERE d.game_id = 'old' ORDER BY d.revision
        ",
            )
            .unwrap();
        let values = history
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            values,
            [
                (5, r#"{"raw":"base"}"#.to_owned(), "solar-ridge".to_owned()),
                (6, r#"{"raw":"updated"}"#.to_owned(), "alternate".to_owned()),
            ]
        );
        let version: i64 = db
            .query_row("SELECT version FROM workspace_schema", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 1, "the old binary must still open the database");
    }

    #[test]
    fn failed_history_migration_rolls_back_and_can_be_retried() {
        let mut db = legacy_connection();
        db.execute_batch("CREATE TABLE workspace_working_history (collision TEXT)")
            .unwrap();
        assert!(migrate(&mut db).is_err());
        let created: i64 = db
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE name IN
             ('workspace_history_schema', 'workspace_history_floor', 'workspace_game_revision')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(created, 0);
        db.execute_batch("DROP TABLE workspace_working_history")
            .unwrap();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();
        let (floor, baseline): (i64, i64) = db
            .query_row(
                "SELECT f.revision, r.revision FROM workspace_history_floor f
             JOIN workspace_history_revisions r USING (game_id) WHERE f.game_id = 'old'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!((floor, baseline), (5, 5));
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            17
        );
        db.execute_batch("UPDATE workspace_history_schema SET version = 999")
            .unwrap();
        assert!(
            matches!(migrate(&mut db), Err(AuthError::Storage(message)) if message.contains("unsupported workspace history version"))
        );
    }

    #[test]
    fn migrates_pre_lifecycle_schema_idempotently() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"
            PRAGMA foreign_keys = ON;
            CREATE TABLE accounts (id INTEGER PRIMARY KEY);
            INSERT INTO accounts VALUES (1);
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
            INSERT INTO workspace_games (id, owner_id, title, visibility, created_at, saved_at)
                VALUES ('g1', 1, 'Pre-lifecycle', 'public', 10, 10);
            INSERT INTO workspace_working VALUES ('g1', 'solar-ridge', 'targets', NULL);
        "#,
        )
        .unwrap();

        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();

        let archived_at: Option<i64> = db
            .query_row(
                "SELECT archived_at FROM workspace_games WHERE id = 'g1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(archived_at.is_none());

        let public_index: String = db
            .query_row(
                "SELECT sql FROM sqlite_schema WHERE type = 'index' AND name = 'workspace_games_public'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(
            public_index.contains("archived_at IS NULL"),
            "{public_index}"
        );

        let index_count: i64 = db
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE type = 'index' AND name IN (
                    'workspace_games_owner_active', 'workspace_games_owner_archived'
                )",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(index_count, 2);

        let has_lifecycle_ops: bool = db
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'workspace_lifecycle_operations')",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(has_lifecycle_ops);
    }

    #[test]
    fn migrates_legacy_workspace_to_strict_asset_tables_idempotently() {
        let mut db = legacy_connection();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();

        let table_count: i64 = db
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name IN (
                    'workspace_game_assets', 'workspace_template_assets'
                )",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(table_count, 2);

        let asset_id = "a".repeat(64);
        // Valid inserts succeed.
        db.execute(
            "INSERT INTO workspace_game_assets (game_id, asset_id, mime_type, width, height, bytes, created_at)
             VALUES ('old', ?1, 'image/png', 64, 64, X'89504E47', 100)",
            [&asset_id],
        )
        .unwrap();

        // CHECK constraints reject bad MIME types, dimensions, and empty/oversized blobs.
        assert!(
            db.execute(
                "INSERT INTO workspace_game_assets (game_id, asset_id, mime_type, width, height, bytes, created_at)
                 VALUES ('old', 'b', 'image/gif', 64, 64, X'01', 100)",
                [],
            )
            .is_err()
        );
        assert!(
            db.execute(
                "INSERT INTO workspace_game_assets (game_id, asset_id, mime_type, width, height, bytes, created_at)
                 VALUES ('old', 'c', 'image/png', 0, 64, X'01', 100)",
                [],
            )
            .is_err()
        );
        assert!(
            db.execute(
                "INSERT INTO workspace_game_assets (game_id, asset_id, mime_type, width, height, bytes, created_at)
                 VALUES ('old', 'd', 'image/png', 64, 1025, X'01', 100)",
                [],
            )
            .is_err()
        );
        assert!(
            db.execute(
                "INSERT INTO workspace_game_assets (game_id, asset_id, mime_type, width, height, bytes, created_at)
                 VALUES ('old', 'e', 'image/png', 64, 64, X'', 100)",
                [],
            )
            .is_err()
        );

        // Template asset insert and ON DELETE CASCADE verification.
        db.execute(
            "INSERT INTO workspace_studio_templates
             (account_id, id, title, created_at, digest, definition, editor, dependencies, origin)
             VALUES (1, 'tpl-1', 'T', 100, X'00', '{}', '{}', '{}', '{}')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO workspace_template_assets
             (account_id, template_id, asset_id, mime_type, width, height, bytes, created_at)
             VALUES (1, 'tpl-1', ?1, 'image/webp', 32, 32, X'52494646', 100)",
            [&asset_id],
        )
        .unwrap();
        db.execute(
            "DELETE FROM workspace_studio_templates WHERE account_id = 1 AND id = 'tpl-1'",
            [],
        )
        .unwrap();
        let remaining_tpl_assets: i64 = db
            .query_row(
                "SELECT count(*) FROM workspace_template_assets",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining_tpl_assets, 0);

        // Cascade delete from workspace_games removes workspace_game_assets.
        db.execute("DELETE FROM workspace_games WHERE id = 'old'", [])
            .unwrap();
        let remaining_game_assets: i64 = db
            .query_row("SELECT count(*) FROM workspace_game_assets", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(remaining_game_assets, 0);
    }
}
