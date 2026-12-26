//! The conversations our programs made. Each is noted before it gets a message
//! and forgotten once it is deleted, so a crash hides none.

use crate::{command_line, settings::Settings};
use std::{fs, io, path::PathBuf, sync::Arc, time::Duration};
use tokio::time::sleep;

/// A program that was just killed may hold its files a little longer.
const TRIES: u32 = 4;
const PAUSE: Duration = Duration::from_millis(400);

#[derive(Clone, Debug)]
pub struct Leftovers {
    settings: Arc<Settings>,
    notes: PathBuf,
    /// Where the command line keeps conversations.
    store: PathBuf,
}

impl Leftovers {
    pub fn new(settings: Arc<Settings>) -> io::Result<Self> {
        let notes = settings.home.join("conversations");
        fs::create_dir_all(&notes)?;
        let store = settings.account.join(".gemini/antigravity-cli");
        Ok(Self {
            settings,
            notes,
            store,
        })
    }

    /// Notes a conversation before anything else can happen to its program.
    pub fn note(&self, id: &str) -> io::Result<()> {
        fs::write(self.notes.join(id), "")
    }

    /// Deletes one conversation: its database, and the folder that the command
    /// line's own cleaning leaves behind.
    pub async fn delete(&self, id: &str) -> Result<(), String> {
        let database = self.store.join(format!("conversations/{id}.db"));
        let folder = self.store.join("brain").join(id);
        for attempt in 0..TRIES {
            if attempt > 0 {
                sleep(PAUSE).await;
            }
            if database.exists() {
                command_line::delete_conversation(&self.settings, id).await;
            }
            let removed = command_line::remove_folder(&folder);
            if removed.is_ok() && !database.exists() {
                return match fs::remove_file(self.notes.join(id)) {
                    // An unwanted start deletes its own, maybe at the same time.
                    Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.to_string()),
                    _ => Ok(()),
                };
            }
        }
        Err(format!("conversation {id} is still there"))
    }

    /// Deletes every noted conversation but the spare's.
    pub async fn clear(&self, spare: Option<&str>) -> Result<(), String> {
        let notes = fs::read_dir(&self.notes).map_err(|error| error.to_string())?;
        for entry in notes {
            let name = entry.map_err(|error| error.to_string())?.file_name();
            let id = name.to_string_lossy();
            if spare != Some(&*id) {
                self.delete(&id).await?;
            }
        }
        Ok(())
    }
}
