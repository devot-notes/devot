//! Short-lived write preconditions from the external writer. No grant is persisted.
use rusqlite::{Transaction, params};
use serde::Deserialize;

use super::{Result, StorageError, valid_hlc, valid_note_id, welcome::TEMPLATES_BOOK_ID};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Grant {
    id: String,
    ai_access_hlc: String,
    deleted_hlc: Option<String>,
}

impl Grant {
    fn live(&self, tx: &Transaction<'_>) -> Result<bool> {
        if self.id == TEMPLATES_BOOK_ID
            || !valid_note_id(&self.id)
            || !valid_hlc(&self.ai_access_hlc)
            || !self.deleted_hlc.as_deref().is_none_or(valid_hlc)
        {
            return Ok(false);
        }
        Ok(tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM books WHERE id=?1 AND ai_access=1 AND deleted_at IS NULL
             AND ai_access_hlc=?2 AND deleted_hlc IS ?3)",
            params![self.id, self.ai_access_hlc, self.deleted_hlc],
            |row| row.get(0),
        )?)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiWriteScope {
    source: Grant,
    target: Grant,
    insert: bool,
}

impl AiWriteScope {
    pub(super) fn check(
        &self,
        tx: &Transaction<'_>,
        id: &str,
        incoming: Option<&str>,
        new_body: bool,
    ) -> Result<()> {
        let hidden = StorageError::Refused("E_NOTE_NOT_FOUND");
        if !self.source.live(tx)? {
            return Err(hidden);
        }
        if self.source != self.target && !self.target.live(tx)? {
            return Err(StorageError::Refused("E_BOOK_NOT_FOUND"));
        }
        if incoming != Some(&self.source.id) && incoming != Some(&self.target.id) {
            return Err(hidden);
        }
        let matches: bool = if self.insert {
            new_body
                && self.source == self.target
                && tx.query_row(
                    "SELECT NOT EXISTS(SELECT 1 FROM notes WHERE id=?1)",
                    [id],
                    |row| row.get(0),
                )?
        } else {
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM notes WHERE id=?1 AND book_id=?2
                AND deleted_at IS NULL AND purged_at IS NULL)",
                params![id, self.source.id],
                |row| row.get(0),
            )?
        };
        if !matches {
            return Err(hidden);
        }
        Ok(())
    }

    pub(super) fn check_parent(&self, tx: &Transaction<'_>, parent: Option<&str>) -> Result<()> {
        if self.insert
            || self.source != self.target
            || parent != Some(&self.source.id)
            || !self.source.live(tx)?
        {
            return Err(StorageError::Refused("E_BOOK_NOT_FOUND"));
        }
        Ok(())
    }

    pub(super) fn check_link(&self, tx: &Transaction<'_>, id: &str) -> Result<()> {
        self.check(tx, id, Some(&self.source.id), false)
    }
}
