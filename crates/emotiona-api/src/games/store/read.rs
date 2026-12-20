use super::super::protocol::{Audience, Cursor, MAX_RECENT, Scope, Visibility};
use super::studio_summary::StudioSummary;
use super::{Result, StoreError, StoredJson};
use rusqlite::{OptionalExtension as _, Row, Transaction, params, types::Type};
use serde::Serialize;
use std::{collections::BTreeMap, io};

pub(in crate::games) struct Game {
    pub(super) id: String,
    pub(super) owner_id: i64,
    pub(super) title: String,
    pub(super) audience: Audience,
    pub(super) content_revision: i64,
    pub(super) saved_at: i64,
    pub(super) public_revision: i64,
    public_changed_at: Option<i64>,
    pub(super) archived_at: Option<i64>,
}

impl Game {
    pub(in crate::games) fn require_active(&self) -> Result<()> {
        if self.archived_at.is_some() {
            return Err(StoreError::Archived);
        }
        Ok(())
    }

    pub(super) fn check_content(&self, expected: i64) -> Result<()> {
        if self.content_revision != expected {
            return Err(StoreError::Revision);
        }
        Ok(())
    }

    pub(super) fn revision_for(&self, member: i64) -> i64 {
        if self.owner_id == member {
            self.content_revision
        } else {
            self.public_revision
        }
    }
}

pub(super) fn game(tx: &Transaction<'_>, id: &str) -> Result<Game> {
    tx.query_row(
        "SELECT owner_id, title, visibility, visibility_revision, content_revision,
                saved_at, public_revision, public_changed_at, archived_at
         FROM workspace_games WHERE id = ?1",
        [id],
        |row| {
            Ok(Game {
                id: id.to_owned(),
                owner_id: row.get(0)?,
                title: row.get(1)?,
                audience: Audience {
                    visibility: visibility(row, 2)?,
                    visibility_revision: row.get(3)?,
                },
                content_revision: row.get(4)?,
                saved_at: row.get(5)?,
                public_revision: row.get(6)?,
                public_changed_at: row.get(7)?,
                archived_at: row.get(8)?,
            })
        },
    )
    .optional()?
    .ok_or(StoreError::Missing)
}

pub(in crate::games) fn owned_game(tx: &Transaction<'_>, member: i64, id: &str) -> Result<Game> {
    let game = game(tx, id)?;
    if game.owner_id != member {
        return Err(StoreError::Missing);
    }
    Ok(game)
}

pub(super) fn accessible_game(tx: &Transaction<'_>, member: i64, id: &str) -> Result<Game> {
    let game = game(tx, id)?;
    if game.owner_id != member
        && (game.archived_at.is_some()
            || game.audience.visibility != Visibility::Public
            || game.public_changed_at.is_none())
    {
        return Err(StoreError::Missing);
    }
    Ok(game)
}

pub(super) fn title(tx: &Transaction<'_>, game_id: &str) -> Result<String> {
    Ok(tx.query_row(
        "SELECT title FROM workspace_games WHERE id = ?1",
        [game_id],
        |row| row.get(0),
    )?)
}

pub(super) fn visibility(row: &Row<'_>, column: usize) -> rusqlite::Result<Visibility> {
    match row.get_ref(column)?.as_str()? {
        "public" => Ok(Visibility::Public),
        "private" => Ok(Visibility::Private),
        _ => Err(rusqlite::Error::FromSqlConversionFailure(
            column,
            Type::Text,
            io::Error::new(io::ErrorKind::InvalidData, "invalid saved visibility").into(),
        )),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct OwnerGame {
    game_id: String,
    title: String,
    owner: String,
    created_at: i64,
    saved_at: i64,
    content_revision: i64,
    visibility: Visibility,
    visibility_revision: i64,
    archived_at: Option<i64>,
    has_studio_draft: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    studio_summary: Option<StudioSummary>,
}

impl OwnerGame {
    fn row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            game_id: row.get(0)?,
            title: row.get(1)?,
            owner: row.get(2)?,
            created_at: row.get(3)?,
            saved_at: row.get(4)?,
            content_revision: row.get(5)?,
            visibility: visibility(row, 6)?,
            visibility_revision: row.get(7)?,
            archived_at: row.get(8)?,
            has_studio_draft: row.get(9)?,
            studio_summary: None,
        })
    }
    fn list_row(row: &Row<'_>) -> rusqlite::Result<Entry> {
        let mut game = Self::row(row)?;
        if let Some(definition) = row.get::<_, Option<String>>(10)? {
            let editor: Option<String> = row.get(11)?;
            game.studio_summary = StudioSummary::read(&definition, editor.as_deref(), row.get(12)?);
        }
        Ok(Entry::Owner(game))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct PublicGame {
    game_id: String,
    title: String,
    owner: String,
    public_changed_at: i64,
    public_revision: i64,
}

impl PublicGame {
    fn row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            game_id: row.get(0)?,
            title: row.get(1)?,
            owner: row.get(2)?,
            public_changed_at: row.get(3)?,
            public_revision: row.get(4)?,
        })
    }
}

const OWNER_COLUMNS: &str = "g.id, g.title, a.username, g.created_at, g.saved_at, g.content_revision, g.visibility, g.visibility_revision, g.archived_at, EXISTS (SELECT 1 FROM workspace_versioned_drafts d WHERE d.game_id = g.id)";
const PUBLIC_COLUMNS: &str = "g.id, g.title, a.username, g.public_changed_at, g.public_revision";
const FROM_GAMES: &str = "FROM workspace_games g JOIN accounts a ON a.id = g.owner_id";
const PUBLIC_FILTER: &str =
    "g.visibility = 'public' AND g.public_changed_at IS NOT NULL AND g.archived_at IS NULL";
const PUBLIC_CATALOG: &str = "g.owner_id <> ?1 AND g.visibility = 'public' AND g.public_changed_at IS NOT NULL AND g.archived_at IS NULL";

#[derive(Serialize)]
#[serde(tag = "access", rename_all = "lowercase")]
enum Entry {
    Owner(OwnerGame),
    Public(PublicGame),
}

impl Entry {
    fn cursor(&self, scope: Scope) -> Cursor {
        match (self, scope) {
            (Self::Owner(game), Scope::Archived) => Cursor {
                time: game.archived_at.unwrap_or(0),
                game_id: game.game_id.clone(),
            },
            (Self::Owner(game), _) => Cursor {
                time: game.saved_at,
                game_id: game.game_id.clone(),
            },
            (Self::Public(game), _) => Cursor {
                time: game.public_changed_at,
                game_id: game.game_id.clone(),
            },
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct GameCounts {
    active: i64,
    archived: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct GameList {
    games: Vec<Entry>,
    next: Option<Cursor>,
    #[serde(skip_serializing_if = "Option::is_none")]
    counts: Option<GameCounts>,
}

pub(super) fn list(
    tx: &Transaction<'_>,
    member: i64,
    now: i64,
    scope: Scope,
    search: &str,
    limit: u8,
    after: Option<Cursor>,
) -> Result<GameList> {
    type Decode = fn(&Row<'_>) -> rusqlite::Result<Entry>;
    let (columns, filter, search_filter, order, decode): (_, _, _, _, Decode) = match scope {
        Scope::Owned => (
            OWNER_COLUMNS,
            "g.owner_id = ?1 AND g.archived_at IS NULL",
            "(?2 = '' OR instr(lower(g.title), lower(?2)) > 0)",
            "saved_at",
            OwnerGame::list_row,
        ),
        Scope::Archived => (
            OWNER_COLUMNS,
            "g.owner_id = ?1 AND g.archived_at IS NOT NULL",
            "(?2 = '' OR instr(lower(g.title), lower(?2)) > 0)",
            "archived_at",
            OwnerGame::list_row,
        ),
        Scope::Public => (
            PUBLIC_COLUMNS,
            PUBLIC_CATALOG,
            "(?2 = '' OR instr(lower(g.title), lower(?2)) > 0 OR instr(a.username, lower(?2)) > 0)",
            "public_changed_at",
            |row| PublicGame::row(row).map(Entry::Public),
        ),
    };
    let page = format!(
        "SELECT {columns} {FROM_GAMES}
         WHERE {filter}
           AND {search_filter}
           AND (?3 IS NULL OR (g.{order}, g.id) < (?3, ?4))
         ORDER BY g.{order} DESC, g.id DESC LIMIT ?5"
    );
    // Finish paging before fetching editor data or inspecting retained results.
    // The public catalog never touches draft or generation data.
    let owner_page = scope != Scope::Public;
    let sql = if owner_page {
        format!(
            "WITH page AS MATERIALIZED ({page})
             SELECT p.*, d.definition, e.source,
                 CASE WHEN d.game_id IS NOT NULL THEN EXISTS (
                     SELECT 1 FROM generation_jobs j
                     JOIN generation_runs r ON r.owner = j.owner AND r.job_id = j.id
                     JOIN generation_artifacts i ON i.owner = j.owner AND i.job_id = j.id AND i.kind = 'input'
                     JOIN generation_artifacts o ON o.owner = j.owner AND o.job_id = j.id AND o.kind = 'result'
                     LEFT JOIN generation_bookmarks b ON b.owner = j.owner AND b.job_id = j.id
                     WHERE j.owner = ?1 AND j.game_id = p.id AND j.ephemeral = 0 AND j.purged = 0
                       AND j.driver = 'lines-generation-v1'
                       AND j.cursor > 0 AND j.cursor <= j.seed_count
                       AND (j.state = 'succeeded'
                            OR (j.state = 'failed' AND j.failure IN ('seed_budget', 'retained_outcomes')))
                       AND ((j.expires_at > ?6 AND i.expires_at > ?6 AND o.expires_at > ?6)
                            OR b.job_id IS NOT NULL)
                 ) ELSE 0 END
             FROM page p
             LEFT JOIN workspace_versioned_drafts d ON d.game_id = p.id
             LEFT JOIN workspace_draft_editor e ON e.game_id = d.game_id
             ORDER BY p.{order} DESC, p.id DESC"
        )
    } else {
        page
    };
    let bindings = params![
        member,
        search,
        after.as_ref().map(|cursor| cursor.time),
        after.as_ref().map(|cursor| &cursor.game_id),
        i64::from(limit) + 1,
        now
    ];
    let mut query = tx.prepare(&sql)?;
    let mut games = query
        .query_map(if owner_page { bindings } else { &bindings[..5] }, decode)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let next = if games.len() > usize::from(limit) {
        games.pop();
        games.last().map(|entry| entry.cursor(scope))
    } else {
        None
    };
    let counts = match scope {
        Scope::Owned | Scope::Archived => Some(tx.query_row(
            "SELECT count(*) FILTER (WHERE archived_at IS NULL),
                    count(*) FILTER (WHERE archived_at IS NOT NULL)
             FROM workspace_games WHERE owner_id = ?1",
            [member],
            |row| {
                Ok(GameCounts {
                    active: row.get(0)?,
                    archived: row.get(1)?,
                })
            },
        )?),
        Scope::Public => None,
    };
    Ok(GameList {
        games,
        next,
        counts,
    })
}

#[derive(Serialize)]
#[serde(
    tag = "access",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub(in crate::games) enum GameView {
    Owner {
        #[serde(flatten)]
        game: OwnerGame,
        working: Working,
        last_opened_at: Option<i64>,
    },
    Public {
        #[serde(flatten)]
        game: PublicGame,
        last_opened_at: Option<i64>,
        reader_run_id: Option<String>,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::games) struct Working {
    active_model: String,
    view: String,
    selected_run_id: Option<String>,
    drafts: BTreeMap<String, StoredJson>,
}

pub(super) fn detail(tx: &Transaction<'_>, member: i64, id: &str) -> Result<GameView> {
    let game = accessible_game(tx, member, id)?;
    detail_for(tx, member, &game)
}

pub(super) fn detail_for(tx: &Transaction<'_>, member: i64, game: &Game) -> Result<GameView> {
    let id = &game.id;
    let (last_opened_at, reader_run_id) = tx.query_row(
        "SELECT opened_at, selected_run_id FROM workspace_recent WHERE member_id = ?1 AND game_id = ?2",
        (member, id),
        |row| Ok((Some(row.get(0)?), row.get(1)?)),
    ).optional()?.unwrap_or_default();
    if game.owner_id == member {
        let game = tx.query_row(
            &format!("SELECT {OWNER_COLUMNS} {FROM_GAMES} WHERE g.id = ?1"),
            [id],
            OwnerGame::row,
        )?;
        let (active_model, view, selected_run_id) = tx.query_row(
            "SELECT active_model, view, selected_run_id FROM workspace_working WHERE game_id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        let mut drafts =
            tx.prepare("SELECT model, draft FROM workspace_drafts WHERE game_id = ?1")?;
        let drafts = drafts
            .query_map([id], |row| Ok((row.get(0)?, StoredJson(row.get(1)?))))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(GameView::Owner {
            game,
            working: Working {
                active_model,
                view,
                selected_run_id,
                drafts,
            },
            last_opened_at,
        })
    } else {
        let game = tx.query_row(
            &format!("SELECT {PUBLIC_COLUMNS} {FROM_GAMES} WHERE g.id = ?1"),
            [id],
            PublicGame::row,
        )?;
        Ok(GameView::Public {
            game,
            last_opened_at,
            reader_run_id,
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecentEntry {
    #[serde(flatten)]
    game: Entry,
    last_opened_at: i64,
    reader_run_id: Option<String>,
}

#[derive(Serialize)]
pub(in crate::games) struct RecentGames {
    games: Vec<RecentEntry>,
}

pub(super) fn recent(tx: &Transaction<'_>, member: i64) -> Result<RecentGames> {
    let mut query = tx.prepare(&format!(
        "SELECT g.id, g.owner_id, r.opened_at, r.selected_run_id
         FROM workspace_recent r JOIN workspace_games g ON g.id = r.game_id
         WHERE r.member_id = ?1 AND g.archived_at IS NULL AND (g.owner_id = ?1 OR ({PUBLIC_FILTER}))
         ORDER BY r.opened_order DESC LIMIT ?2"
    ))?;
    let opens = query.query_map((member, MAX_RECENT), |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, i64>(1)?,
            row.get(2)?,
            row.get(3)?,
        ))
    })?;
    let mut games = Vec::with_capacity(usize::from(MAX_RECENT));
    for open in opens {
        let (id, owner, last_opened_at, reader_run_id) = open?;
        let game = if owner == member {
            Entry::Owner(tx.query_row(
                &format!("SELECT {OWNER_COLUMNS} {FROM_GAMES} WHERE g.id = ?1"),
                [&id],
                OwnerGame::row,
            )?)
        } else {
            Entry::Public(tx.query_row(
                &format!("SELECT {PUBLIC_COLUMNS} {FROM_GAMES} WHERE g.id = ?1"),
                [&id],
                PublicGame::row,
            )?)
        };
        games.push(RecentEntry {
            game,
            last_opened_at,
            reader_run_id,
        });
    }
    Ok(RecentGames { games })
}
