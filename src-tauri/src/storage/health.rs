//! Aggregate queue depths only. No titles, paths, attachment bytes or search text.
use super::{Result, Store};
use serde::Serialize;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryHealth {
    pub notes: i64,
    pub search: i64,
    pub attachments: i64,
    pub pending_sync: i64,
}

impl Store {
    pub fn library_health(&self) -> Result<LibraryHealth> {
        Ok(self.conn.query_row(
            "SELECT (SELECT count(*) FROM notes WHERE deleted_at IS NULL),
                    (SELECT count(*) FROM search_stale) + (SELECT count(*) FROM task_pending p
                        JOIN notes n ON n.id=p.note_id WHERE p.overflow=0 AND NOT EXISTS
                        (SELECT 1 FROM search_stale s WHERE s.rowid=n.rowid)),
                    (SELECT count(*) FROM image_text_stale),
                    (SELECT count(*) FROM sync_records WHERE edits <> synced)",
            [],
            |row| {
                Ok(LibraryHealth {
                    notes: row.get(0)?,
                    search: row.get(1)?,
                    attachments: row.get(2)?,
                    pending_sync: row.get(3)?,
                })
            },
        )?)
    }
}
