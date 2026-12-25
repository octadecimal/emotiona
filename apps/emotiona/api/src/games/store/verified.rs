use super::{
    Receipt, Result, StoreError, authorized, create, previous_receipt, read, runs, save_draft,
    set_selection, snapshots, update_content, with_receipt,
};
use crate::{
    AppState,
    auth::CurrentAccount,
    bundle::{Regenerated, verify_same_game_file},
    games::{
        Failure,
        protocol::{Audience, MAX_RUNS, View, Visibility, new_game_id},
        work::{Pending, RunChange, RunInputs, Work, Write},
    },
};
use rusqlite::Transaction;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize)]
#[serde(untagged)]
#[allow(clippy::large_enum_variant)]
pub(in crate::games) enum VerifiedOutput {
    Run(runs::HydratedRun),
    Saved(Receipt),
}

impl VerifiedOutput {
    pub(in crate::games) fn response_limit(&self) -> usize {
        match self {
            Self::Run(_) => crate::MAX_RESPONSE_BYTES,
            Self::Saved(_) => crate::games::MAX_RESPONSE_BYTES,
        }
    }
}

pub(in crate::games) fn execute_work(
    state: &AppState,
    account: &CurrentAccount,
    context: &str,
    work: Work<'_>,
) -> std::result::Result<VerifiedOutput, Failure> {
    let access = Access {
        state,
        account,
        context,
    };
    match work {
        Work::Read {
            game_id,
            run_id,
            expected,
        } => access
            .hydrate(&game_id, &run_id, expected)
            .map(VerifiedOutput::Run),
        Work::Change {
            write,
            expected,
            audience,
            change,
        } => access
            .change_run(&write, expected, audience, change)
            .map(VerifiedOutput::Saved),
        Work::CopyRun {
            write,
            run_id,
            expected,
            visibility,
            title,
        } => access
            .copy_run(&write, &run_id, expected, visibility, title)
            .map(VerifiedOutput::Saved),
        Work::CopyConflict {
            write,
            base,
            title,
            changes,
        } => access
            .copy_conflict(&write, base, title, changes)
            .map(VerifiedOutput::Saved),
    }
}

struct Access<'a> {
    state: &'a AppState,
    account: &'a CurrentAccount,
    context: &'a str,
}

type JobResult<T> = std::result::Result<T, Failure>;

impl Access<'_> {
    fn transaction<T>(
        &self,
        write: bool,
        job: impl FnOnce(&Transaction<'_>, i64, i64) -> Result<T>,
    ) -> Result<T> {
        authorized(
            &self.state.auth,
            self.account,
            Some(self.context),
            write,
            |tx, now| job(tx, self.account.account_id, now),
        )
    }

    fn previous(&self, write: &Write) -> Result<Option<Receipt>> {
        self.transaction(false, |tx, member, _| {
            previous_receipt(tx, member, &write.operation_id, &write.digest)
        })
    }

    fn commit(
        &self,
        write: &Write,
        job: impl FnOnce(&Transaction<'_>, i64, i64) -> Result<Receipt>,
    ) -> Result<Receipt> {
        self.transaction(true, |tx, member, now| {
            with_receipt(tx, member, &write.operation_id, &write.digest, || {
                job(tx, member, now)
            })
        })
    }

    fn hydrate(
        &self,
        game_id: &str,
        run_id: &str,
        expected: Option<i64>,
    ) -> JobResult<runs::HydratedRun> {
        let record = self.transaction(false, |tx, member, _| {
            runs::detail(tx, member, game_id, run_id, expected)
        })?;
        let revision = record.revision();
        let _permit = self.state.acquire_run()?;
        let verified = record.verify(true);
        let hydrated = record.hydrate(verified)?;
        self.transaction(false, |tx, member, _| {
            runs::accessible_revision(tx, member, game_id, Some(revision))?;
            Ok(())
        })?;
        Ok(hydrated)
    }

    fn change_run(
        &self,
        write: &Write,
        expected: i64,
        audience: Audience,
        change: RunChange<'_>,
    ) -> JobResult<Receipt> {
        if let Some(receipt) = self.previous(write)? {
            return Ok(receipt);
        }
        let game_id = &write.game_id;
        let existing = self.transaction(false, |tx, member, _| {
            check_write(tx, member, game_id, expected, audience)?;
            match &change {
                RunChange::Append {
                    run_id,
                    source_run_id,
                    ..
                } => {
                    if runs::run_exists(tx, game_id, run_id)? {
                        return Err(StoreError::Invalid);
                    }
                    if let Some(source) = source_run_id {
                        runs::require_run(tx, game_id, source)?;
                    }
                    Ok(None)
                }
                RunChange::Edit { run_id, .. } => {
                    runs::detail(tx, member, game_id, run_id, Some(expected)).map(Some)
                }
            }
        })?;
        let _permit = self.state.acquire_run()?;
        let run_id = change.run_id().to_owned();
        let record = match change {
            RunChange::Append {
                origin,
                source_run_id,
                inputs,
                ..
            } => runs::Record::from_verified(
                &generate(game_id, inputs)?,
                Some((origin, source_run_id)),
            )?,
            RunChange::Edit { model, swaps, .. } => {
                let mut verified = existing.ok_or(StoreError::Missing)?.verify(false)?;
                verified.replace_swaps(model, swaps)?;
                runs::Record::from_verified(&verified, None)?
            }
        };
        Ok(self.commit(write, |tx, member, now| {
            let mut game = check_write(tx, member, game_id, expected, audience)?;
            record.store(tx, game_id, &run_id)?;
            update_content(tx, &mut game, now, true)?;
            Ok(Receipt::new(&game))
        })?)
    }

    fn copy_run(
        &self,
        write: &Write,
        run_id: &str,
        expected: i64,
        visibility: Visibility,
        title: Option<String>,
    ) -> JobResult<Receipt> {
        if let Some(receipt) = self.previous(write)? {
            return Ok(receipt);
        }
        let (source, title) = self.transaction(false, |tx, member, _| {
            let source = runs::detail(tx, member, &write.game_id, run_id, Some(expected))?;
            let title = title.map_or_else(|| read::title(tx, &write.game_id), Ok)?;
            Ok((source, title))
        })?;
        let _permit = self.state.acquire_run()?;
        let verified = source.verify(false)?;
        let record = runs::Record::from_verified(&verified, Some(("copied", None)))?;
        let game_id = new_game_id()?;
        let new_run_id = new_game_id()?;
        Ok(self.commit(write, |tx, member, now| {
            runs::accessible_revision(tx, member, &write.game_id, Some(expected))?;
            create(tx, member, &game_id, &title, visibility, now)?;
            let mut game = read::owned_game(tx, member, &game_id)?;
            record.store(tx, &game_id, &new_run_id)?;
            update_content(tx, &mut game, now, true)?;
            snapshots::initial_copy_revision(tx, &game_id)?;
            Ok(Receipt::new(&game))
        })?)
    }

    fn copy_conflict(
        &self,
        write: &Write,
        base: i64,
        title: Option<String>,
        changes: Vec<Pending<'_>>,
    ) -> JobResult<Receipt> {
        if let Some(receipt) = self.previous(write)? {
            return Ok(receipt);
        }
        let (ids, title) = self.transaction(false, |tx, member, _| {
            snapshots::check_base(tx, member, &write.game_id, base)?;
            let ids = snapshots::run_ids(tx, &write.game_id, base)?;
            let title = title.map_or_else(|| read::title(tx, &write.game_id), Ok)?;
            Ok((ids, title))
        })?;
        let _permit = changes
            .iter()
            .any(|change| matches!(change, Pending::Run(_)))
            .then(|| self.state.acquire_run())
            .transpose()?;
        let mut staged = Recovery::new(ids)?;
        let mut regenerated = BTreeMap::new();
        for change in changes {
            match change {
                Pending::Run(RunChange::Append {
                    run_id,
                    origin,
                    source_run_id,
                    inputs,
                }) => {
                    let mapped_source = source_run_id
                        .as_deref()
                        .map(|id| staged.mapped(id))
                        .transpose()?
                        .cloned();
                    if staged.ids.contains_key(&run_id) {
                        return Err(StoreError::Invalid.into());
                    }
                    if staged.ids.len() >= MAX_RUNS as usize {
                        return Err(StoreError::Limit.into());
                    }
                    let result = generate(&write.game_id, inputs)?;
                    let record =
                        runs::Record::from_verified(&result, Some((origin, mapped_source)))?;
                    let mapped_id = new_game_id()?;
                    staged.ids.insert(run_id.clone(), mapped_id.clone());
                    regenerated.insert(run_id, result);
                    staged.changes.push(Staged::Run(mapped_id, record));
                }
                Pending::Run(RunChange::Edit {
                    run_id,
                    model,
                    swaps,
                }) => {
                    let mapped_id = staged.mapped(&run_id)?.clone();
                    let result = match regenerated.entry(run_id) {
                        std::collections::btree_map::Entry::Occupied(entry) => entry.into_mut(),
                        std::collections::btree_map::Entry::Vacant(entry) => {
                            let original = self.transaction(false, |tx, member, _| {
                                snapshots::check_base(tx, member, &write.game_id, base)?;
                                runs::historical_run(tx, &write.game_id, entry.key(), base)
                            })?;
                            entry.insert(original.verify(false)?)
                        }
                    };
                    result.replace_swaps(model, swaps)?;
                    let record = runs::Record::from_verified(result, None)?;
                    staged.changes.push(Staged::Run(mapped_id, record));
                }
                Pending::Draft { model, draft } => staged.changes.push(Staged::Draft(model, draft)),
                Pending::Selection {
                    active_model,
                    view,
                    selected_run_id,
                } => {
                    let mapped = selected_run_id
                        .as_deref()
                        .map(|id| staged.mapped(id))
                        .transpose()?
                        .cloned();
                    staged
                        .changes
                        .push(Staged::Selection(active_model, view, mapped));
                }
            }
        }
        let game_id = new_game_id()?;
        Ok(self.commit(write, |tx, member, now| {
            snapshots::check_base(tx, member, &write.game_id, base)?;
            create(tx, member, &game_id, &title, Visibility::Private, now)?;
            snapshots::copy_base(tx, &write.game_id, base, &game_id, &staged.ids)?;
            for change in staged.changes {
                match change {
                    Staged::Run(id, record) => record.store(tx, &game_id, &id)?,
                    Staged::Draft(model, draft) => {
                        save_draft(tx, &game_id, &model, draft.as_deref())?
                    }
                    Staged::Selection(model, view, run) => {
                        set_selection(tx, &game_id, &model, view, run.as_deref())?
                    }
                }
            }
            let mut game = read::owned_game(tx, member, &game_id)?;
            update_content(tx, &mut game, now, false)?;
            snapshots::initial_copy_revision(tx, &game_id)?;
            Ok(Receipt::new(&game))
        })?)
    }
}

struct Recovery {
    ids: BTreeMap<String, String>,
    changes: Vec<Staged>,
}

impl Recovery {
    fn new(ids: Vec<String>) -> Result<Self> {
        let ids = ids
            .into_iter()
            .map(|id| Ok((id, new_game_id()?)))
            .collect::<Result<_>>()?;
        Ok(Self {
            ids,
            changes: Vec::new(),
        })
    }

    fn mapped(&self, id: &str) -> Result<&String> {
        self.ids.get(id).ok_or(StoreError::Missing)
    }
}

enum Staged {
    Run(String, runs::Record),
    Draft(String, Option<String>),
    Selection(String, View, Option<String>),
}

pub(super) fn check_write(
    tx: &Transaction<'_>,
    member: i64,
    game_id: &str,
    expected: i64,
    audience: Audience,
) -> Result<read::Game> {
    let game = read::owned_game(tx, member, game_id)?;
    game.require_active()?;
    if game.audience != audience {
        return Err(StoreError::Audience(game.audience));
    }
    game.check_content(expected)?;
    Ok(game)
}

fn generate(game_id: &str, inputs: RunInputs<'_>) -> JobResult<runs::Verified> {
    Ok(match inputs {
        RunInputs::Generated(spec) => {
            runs::Verified::Fixed(Box::new(Regenerated::new(spec, Vec::new(), false)?))
        }
        RunInputs::Replay(raw) => {
            runs::Verified::Fixed(Box::new(verify_same_game_file(raw, game_id)?))
        }
        RunInputs::ReelReplay(raw) => runs::Verified::Reels(Box::new(
            crate::v3::bundle::verify_same_game_file(raw, game_id)?,
        )),
        RunInputs::Symbols(raw) => runs::Verified::Symbols(Box::new(
            crate::v2::bundle::Regenerated::new(raw, Vec::new())?,
        )),
        RunInputs::Reels(raw) => runs::Verified::Reels(Box::new(
            crate::v3::bundle::Regenerated::new(raw, Vec::new())?,
        )),
    })
}
