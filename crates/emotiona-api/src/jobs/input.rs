use emotiona_contract::resolution::{read_canonical_lines, resolve_lines};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};

use super::{
    Error, Result,
    generation::{Revision, Sweep},
};
use emotiona_contract::feasibility::PlanInput;

pub(super) const MAX_BODY: usize = 1024 * 1024 + 16 * 1024;
pub(super) const MAX_INPUT: usize = MAX_BODY;
pub(super) const BATCH: u32 = 64;
pub(super) const MAX_SEEDS: u32 = 4096;
const DRIVER: &str = "seed-stub-v1";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Submission {
    version: u8,
    pub(super) driver: Option<Driver>,
    pub(super) id: String,
    pub(super) owner: String,
    pub(super) draft: Option<Box<RawValue>>,
    pub(super) settings: Box<RawValue>,
    pub(super) plan: Option<PlanInput>,
    pub(super) revision: Option<Revision>,
    pub(super) sweep: Option<Sweep>,
    pub(super) game_id: Option<String>,
    #[serde(default)]
    pub(super) ephemeral: bool,
}

#[derive(Deserialize)]
pub(super) enum Driver {
    #[serde(rename = "seed-stub-v1")]
    Stub,
    #[serde(rename = "lines-optimizer-v1")]
    Optimizer,
    #[serde(rename = "lines-optimizer-v2")]
    OptimizerV2,
    #[serde(rename = "lines-generation-v1")]
    Generation,
}

pub(super) fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Settings {
    pub(super) first_seed: u32,
    pub(super) seed_count: u32,
    pub(super) retain_modulo: u32,
}

impl Settings {
    fn valid(&self) -> bool {
        (1..=MAX_SEEDS).contains(&self.seed_count)
            && (2..=64).contains(&self.retain_modulo)
            && self.first_seed.checked_add(self.seed_count - 1).is_some()
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Input {
    driver: String,
    pub(super) snapshot_hash: String,
    snapshot: Box<RawValue>,
    target_hash: Option<String>,
    pub(super) settings: Settings,
}

pub(super) struct Prepared {
    pub(super) driver: &'static str,
    pub(super) snapshot_hash: String,
    pub(super) seed_count: u32,
    pub(super) bytes: Vec<u8>,
    pub(super) reservation: usize,
    pub(super) ephemeral: bool,
}

impl Submission {
    pub(super) fn validate(&self) -> Result<()> {
        let valid_game_id = self
            .game_id
            .as_deref()
            .is_none_or(crate::request::valid_game_id);
        let revision_matches = match (&self.game_id, &self.revision) {
            (Some(game_id), Some(revision)) => game_id == &revision.game_id,
            _ => true,
        };
        if self.version == 1
            && valid_id(&self.id)
            && self.settings.get().starts_with('{')
            && valid_game_id
            && revision_matches
            && !(self.ephemeral && matches!(self.driver, None | Some(Driver::Stub)))
        {
            Ok(())
        } else {
            Err(Error::Invalid)
        }
    }

    pub(super) fn prepare(&self) -> Result<Prepared> {
        self.validate()?;
        if self.plan.is_some() || self.revision.is_some() || self.sweep.is_some() {
            return Err(Error::Invalid);
        }
        let draft = self.draft.as_deref().ok_or(Error::Invalid)?;
        if matches!(self.driver, Some(Driver::Optimizer)) {
            return super::optimizer::prepare(draft, &self.settings, self.ephemeral);
        }
        if matches!(self.driver, Some(Driver::OptimizerV2)) {
            return super::optimizer::prepare_v2(draft, &self.settings, self.ephemeral);
        }
        let settings: Settings =
            serde_json::from_str(self.settings.get()).map_err(|_| Error::Invalid)?;
        if !settings.valid() {
            return Err(Error::Invalid);
        }
        let resolved = resolve_lines(draft.get()).map_err(|_| Error::Invalid)?;
        let snapshot =
            serde_json::from_slice(resolved.canonical_math()).map_err(|_| Error::Invalid)?;
        let input = Input {
            driver: DRIVER.into(),
            snapshot_hash: resolved.math_hash().into(),
            snapshot,
            target_hash: resolved.target_hash().map(str::to_owned),
            settings,
        };
        let bytes = serde_json::to_vec(&input)?;
        if bytes.len() > MAX_INPUT {
            return Err(Error::Limit("input_bytes"));
        }
        // Hold capacity for both checkpoint and result at once. An encoded
        // u32 needs at most 10 digits and a comma. Include row/JSON overhead.
        let retained = input
            .settings
            .seed_count
            .div_ceil(input.settings.retain_modulo) as usize;
        let reservation = bytes.len() + 2 * 11 * retained + 8192;
        Ok(Prepared {
            driver: DRIVER,
            snapshot_hash: input.snapshot_hash,
            seed_count: input.settings.seed_count,
            bytes,
            reservation,
            ephemeral: false,
        })
    }
}

impl Input {
    pub(super) fn reopen(bytes: &[u8], snapshot_hash: &str) -> Option<Self> {
        if bytes.len() > MAX_INPUT {
            return None;
        }
        let input: Self = serde_json::from_slice(bytes).ok()?;
        if input.driver != DRIVER
            || !input.settings.valid()
            || input.snapshot_hash != snapshot_hash
            || serde_json::to_vec(&input).ok()? != bytes
        {
            return None;
        }
        let snapshot = read_canonical_lines(input.snapshot.get().as_bytes()).ok()?;
        (snapshot.math_hash() == snapshot_hash).then_some(input)
    }
}

pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn input_digest(owner: i64, id: &str, bytes: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(b"emotiona-generation-input-v1\0");
    hash.update(owner.to_be_bytes());
    hash.update(id);
    hash.update(bytes);
    format!("{:x}", hash.finalize())
}

pub(super) fn checkpoint_digest(input_digest: &str, cursor: u32, retained: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(b"emotiona-generation-checkpoint-v1\0");
    hash.update(input_digest);
    hash.update(cursor.to_be_bytes());
    hash.update(retained);
    format!("{:x}", hash.finalize())
}
