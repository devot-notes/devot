use rusqlite::{OptionalExtension, Transaction, TransactionBehavior, params};
use std::collections::HashSet;

use super::agent_writes::{AGENT_WRITES_KEEP_SQL, AGENT_WRITES_PUT_SQL};
use super::{
    AgentWriteRow, GraphDirection, GraphEligibility, GraphNote, GraphWindow, LinkGraph, NoteBody,
    NoteHead, NoteMeta, NoteRecord, NoteSummary, Result, StorageError, Store, TrashedNote,
};

/// The same statements as the TypeScript adapter's (tests/support/sqlite-adapter.ts, LIST_SQL; a test compares
/// them). Each reads an index that covers it (migration 0014), never a note's row: a note's small
/// columns come after its Markdown and its Yjs state, so reading them from the row walks every
/// overflow page of both.
pub(super) const NOTES_LIST_SQL: &str = "SELECT id, title, created_at AS createdAt, updated_at AS updatedAt, book_id AS bookId, status, pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds,
            body_version AS bodyVersion
     FROM notes INDEXED BY notes_list
     WHERE deleted_at IS NULL AND (@excludeBook IS NULL OR book_id IS NULL OR book_id <> @excludeBook)
     ORDER BY updated_at DESC, id DESC LIMIT @limit";
/// Backlinks: the list's index in its order, keeping the notes the link index has as linking to
/// `@id`, so it stops at a page and reads no row.
pub(super) const BACKLINKS_SQL: &str = "SELECT id, title, created_at AS createdAt, updated_at AS updatedAt, book_id AS bookId, status, pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds,
            body_version AS bodyVersion
     FROM notes INDEXED BY notes_list
     WHERE deleted_at IS NULL AND purged_at IS NULL AND id <> @id
       AND (book_id IS NULL OR book_id <> @excludeBook)
       AND id IN (SELECT source_id FROM links WHERE target_id = @id)
     ORDER BY updated_at DESC, id DESC LIMIT @limit";
/// The graph's links: directed links from live notes outside `@excludeBook`, flagging whether the
/// target is live outside `@excludeBook`.
pub(super) const LINK_GRAPH_SQL: &str = "SELECT l.source_id, l.target_id,
            (t.id IS NOT NULL AND t.deleted_at IS NULL AND t.purged_at IS NULL) AS targetLive
     FROM links l
     JOIN notes s ON s.id = l.source_id
     LEFT JOIN notes t ON t.id = l.target_id
     WHERE l.source_id <> l.target_id
       AND s.deleted_at IS NULL AND s.purged_at IS NULL AND (s.book_id IS NULL OR s.book_id <> @excludeBook)
       AND (t.id IS NULL OR t.deleted_at IS NOT NULL OR t.purged_at IS NOT NULL
            OR t.book_id IS NULL OR t.book_id <> @excludeBook)
     ORDER BY l.source_id, l.target_id LIMIT @limit";
/// Seek both link indexes for a bounded selection. The incoming arm skips internal edges already
/// visited by the outgoing arm. No global ordering or full-library scan before the cap.
pub(super) const GRAPH_WINDOW_SQL: &str = "WITH selected(id) AS MATERIALIZED (SELECT value FROM json_each(@ids))
     SELECT l.source_id, l.target_id,
            (t.id IS NOT NULL AND t.deleted_at IS NULL AND t.purged_at IS NULL) AS targetLive
     FROM (
       SELECT source_id, target_id, 0 AS inbound FROM links
       WHERE @outgoing AND source_id IN selected
       UNION ALL
       SELECT source_id, target_id, 1 FROM links
       WHERE @incoming AND target_id IN selected AND (NOT @outgoing OR source_id NOT IN selected)
     ) l
     JOIN notes s ON s.id = l.source_id
     LEFT JOIN notes t ON t.id = l.target_id
     WHERE l.source_id <> l.target_id
       AND s.deleted_at IS NULL AND s.purged_at IS NULL AND (s.book_id IS NULL OR s.book_id <> @excludeBook)
       AND (t.id IS NULL OR t.deleted_at IS NOT NULL OR t.purged_at IS NOT NULL
            OR t.book_id IS NULL OR t.book_id <> @excludeBook)
       AND (NOT l.inbound OR targetLive)
       AND (NOT @inside OR NOT targetLive OR l.target_id IN selected)
     LIMIT @limit";
/// Live notes outside `@excludeBook` (including orphans), read from `notes_list` without touching
/// body blobs.
pub(super) const GRAPH_NOTES_SQL: &str =
    "SELECT id, title, book_id AS bookId, status, pinned, updated_at AS updatedAt,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds
     FROM notes INDEXED BY notes_list
     WHERE deleted_at IS NULL AND (book_id IS NULL OR book_id <> @excludeBook)
     ORDER BY updated_at DESC, id DESC LIMIT @noteLimit";
/// The requested IDs are already distinct. Read just the graph projection and
/// sort once, after combining these rows with the initial metadata window.
pub(super) const GRAPH_ENDPOINTS_SQL: &str =
    "SELECT n.id, n.title, n.book_id AS bookId, n.status, n.pinned, n.updated_at AS updatedAt,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = n.id AND nt.present = 1) AS tagIds
     FROM json_each(@ids) j JOIN notes n ON n.id = j.value
     WHERE n.deleted_at IS NULL AND n.purged_at IS NULL
       AND (n.book_id IS NULL OR n.book_id <> @excludeBook)";
/// Cap on raw live notes returned for graph filtering before layout capping.
pub const MAX_GRAPH_NOTES_RAW: i64 = 10_000;
pub(super) const TRASH_LIST_SQL: &str =
    "SELECT id, title, deleted_at AS deletedAt, book_id AS bookId FROM notes INDEXED BY notes_trash
     WHERE deleted_at IS NOT NULL AND purged_at IS NULL ORDER BY deleted_at DESC, id DESC";
/// Rows by ID (`@ids`, a JSON array), as the TypeScript adapter's LIST_SQL has them: each found
/// through the primary key and read from its row, blobs and all, which for a page of IDs costs
/// far less than the list's index of every note.
pub(super) const NOTE_SUMMARIES_SQL: &str = "SELECT id, title, created_at AS createdAt, updated_at AS updatedAt, book_id AS bookId, status, pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds,
            body_version AS bodyVersion
     FROM notes
     WHERE id IN (SELECT value FROM json_each(@ids)) AND deleted_at IS NULL
     ORDER BY updated_at DESC, id DESC";
pub(super) const NOTE_BODIES_SQL: &str = "SELECT n.id, n.title, n.body_md AS bodyMd FROM json_each(@ids) j JOIN notes n ON n.id = j.value
     WHERE n.purged_at IS NULL ORDER BY j.key";
/// MAX_HEAD_CHARS in src/core/storage.ts (a policy test checks they match).
pub const MAX_HEAD_CHARS: i64 = 8_192;
pub(super) const NOTE_HEADS_SQL: &str = "SELECT n.id, substr(n.body_md, 1, @chars) AS head,
            substr(n.body_md, @chars + 1, 1) NOT IN ('', char(10), char(13)) AS continued
     FROM json_each(@ids) j JOIN notes n ON n.id = j.value
     WHERE n.purged_at IS NULL AND (@preview OR substr(n.body_md, 1, 3) = '---') ORDER BY j.key";

pub(super) fn summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSummary> {
    let tags: Option<String> = row.get(7)?;
    Ok(NoteSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        created_at: row.get(2)?,
        updated_at: row.get(3)?,
        book_id: row.get(4)?,
        status: row.get(5)?,
        pinned: row.get(6)?,
        tag_ids: tags
            .map(|t| t.split(',').map(String::from).collect())
            .unwrap_or_default(),
        body_version: row.get(8)?,
        excerpt: None,
        task: None,
        link: None,
    })
}

fn graph_note(row: &rusqlite::Row<'_>) -> rusqlite::Result<GraphNote> {
    let tags: Option<String> = row.get(6)?;
    Ok(GraphNote {
        id: row.get(0)?,
        title: row.get(1)?,
        book_id: row.get(2)?,
        status: row.get(3)?,
        pinned: row.get(4)?,
        updated_at: row.get(5)?,
        tag_ids: tags
            .map(|t| t.split(',').map(String::from).collect())
            .unwrap_or_default(),
    })
}

impl Store {
    #[cfg(test)]
    pub fn list_notes(&self) -> Result<Vec<NoteSummary>> {
        self.list_notes_page(None, None)
    }

    /// `list_notes` without the notes in `exclude_book`, at most `limit` of them.
    pub fn list_notes_page(
        &self,
        exclude_book: Option<&str>,
        limit: Option<u32>,
    ) -> Result<Vec<NoteSummary>> {
        let mut statement = self.conn.prepare_cached(NOTES_LIST_SQL)?;
        let limit = limit.map_or(-1, i64::from);
        let rows = statement.query_map(
            rusqlite::named_params! { "@excludeBook": exclude_book, "@limit": limit },
            summary,
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The list rows of the live notes among `ids`, in list order.
    pub fn get_summaries(&self, ids: &[String]) -> Result<Vec<NoteSummary>> {
        let mut statement = self.conn.prepare_cached(NOTE_SUMMARIES_SQL)?;
        let ids = serde_json::to_string(ids).unwrap_or_else(|_| "[]".into());
        let rows = statement.query_map(rusqlite::named_params! { "@ids": ids }, summary)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The notes the owner wrote or kept, trashed ones included: purged notes and the fixed-ID
    /// first-launch ones (`00000000-0000-7000-8000-…`, the same on every device) are left out while
    /// they are as seeded. One changed since, which keeps its ID, counts: it merges like any note.
    pub fn own_note_count(&self) -> Result<u64> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE purged_at IS NULL
               AND (id NOT LIKE '00000000-0000-7000-8000-%' OR updated_at <> created_at)",
            [],
            |row| row.get(0),
        )?;
        Ok(u64::try_from(count).unwrap_or(0))
    }

    /// Whether a row for `id` is stored, trashed and purged notes included.
    pub fn has_note(&self, id: &str) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM notes WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )?)
    }

    /// Whether a write of note `id` carrying `deleted_at` and `deleted_hlc` takes its stored row
    /// out of the Trash: the merge in `put_note_with_writes` and `put_note_meta` keeps the newer
    /// stamp, so only a newer stamp with no `deleted_at` clears it.
    pub fn restores_note(
        &self,
        id: &str,
        deleted_at: Option<i64>,
        deleted_hlc: Option<&str>,
    ) -> Result<bool> {
        if deleted_at.is_some() {
            return Ok(false);
        }
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL
               AND COALESCE(?2, '') > COALESCE(deleted_hlc, ''))",
            params![id, deleted_hlc],
            |row| row.get(0),
        )?)
    }

    /// The bodies of `ids` in their order, trashed notes included; purged and unknown IDs are left out.
    pub fn get_bodies(&self, ids: &[String]) -> Result<Vec<NoteBody>> {
        let mut statement = self.conn.prepare_cached(NOTE_BODIES_SQL)?;
        let ids = serde_json::to_string(ids).unwrap_or_else(|_| "[]".into());
        let rows = statement.query_map(rusqlite::named_params! { "@ids": ids }, |row| {
            Ok(NoteBody {
                id: row.get(0)?,
                title: row.get(1)?,
                body_md: row.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// At most MAX_HEAD_CHARS of each body, in order. Only preview warm-up reads bodies
    /// without a front matter fence. Purged and unknown IDs are left out.
    pub fn get_heads(&self, ids: &[String], preview: bool) -> Result<Vec<NoteHead>> {
        let mut statement = self.conn.prepare_cached(NOTE_HEADS_SQL)?;
        let ids = serde_json::to_string(ids).unwrap_or_else(|_| "[]".into());
        let rows = statement.query_map(
            rusqlite::named_params! { "@ids": ids, "@chars": MAX_HEAD_CHARS, "@preview": preview },
            |row| {
                Ok(NoteHead {
                    id: row.get(0)?,
                    head: row.get(1)?,
                    continued: row.get(2)?,
                })
            },
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// With `trashed`, a trashed note too (never a purged one).
    pub fn get_note(&self, id: &str, trashed: bool) -> Result<Option<NoteRecord>> {
        self.read_note(
            "SELECT id, title, title_hlc, body_md, ydoc, created_at, updated_at,
                    deleted_at, deleted_hlc, book_id, book_hlc, status, status_hlc,
                    pinned, pinned_hlc, body_version, dates_hlc
             FROM notes WHERE id = ?1 AND purged_at IS NULL AND (?2 OR deleted_at IS NULL)",
            id,
            trashed,
        )
    }

    /// `get_note` of a note out of the Trash for its editor, which reads the body from the Yjs
    /// state: `body_md` is left empty, and never read.
    pub fn open_note(&self, id: &str) -> Result<Option<NoteRecord>> {
        self.read_note(
            "SELECT id, title, title_hlc, '', ydoc, created_at, updated_at,
                    deleted_at, deleted_hlc, book_id, book_hlc, status, status_hlc,
                    pinned, pinned_hlc, body_version, dates_hlc
             FROM notes WHERE id = ?1 AND purged_at IS NULL AND (?2 OR deleted_at IS NULL)",
            id,
            false,
        )
    }

    fn read_note(&self, sql: &str, id: &str, trashed: bool) -> Result<Option<NoteRecord>> {
        let mut statement = self.conn.prepare_cached(sql)?;
        Ok(statement
            .query_row(params![id, trashed], |row| {
                Ok(NoteRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    title_hlc: row.get(2)?,
                    body_md: row.get(3)?,
                    ydoc: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                    deleted_at: row.get(7)?,
                    deleted_hlc: row.get(8)?,
                    book_id: row.get(9)?,
                    book_hlc: row.get(10)?,
                    status: row.get(11)?,
                    status_hlc: row.get(12)?,
                    pinned: row.get(13)?,
                    pinned_hlc: row.get(14)?,
                    body_version: row.get(15)?,
                    dates_hlc: row.get(16)?,
                })
            })
            .optional()?)
    }

    #[cfg(test)]
    pub fn put_scoped_note(
        &mut self,
        note: &NoteRecord,
        links: &[String],
        writes: Option<&[AgentWriteRow]>,
        scope: Option<&super::AiWriteScope>,
    ) -> Result<()> {
        self.put_reviewed_note(note, links, writes, scope, None)
    }

    /// Each metadata field keeps the value with the newer HLC, so a stale copy never undoes a newer
    /// change. The body (Yjs state and its snapshot) is written as given. The TypeScript adapter
    /// (tests/support/sqlite-adapter.ts) does the same. Also replaces the note's link index rows
    /// with `links`, unless the note was purged.
    /// A compare-and-set on the body: the note is written only while its stored body is still at
    /// `note.body_version`, the version its writer last saw, and its body moves on to the next one.
    /// A write based on another version, which would go over a body another process wrote since, is
    /// refused with `StorageError::BodyStale` and changes nothing; its writer takes the stored body
    /// in and writes again. A purged note is left alone, whatever the version, and the write is
    /// refused with `StorageError::Purged` so its writer hears it is gone rather than a false success.
    /// With `writes`, the note's agent_writes rows are replaced in the same transaction, each
    /// keeping whether it was seen; `None` leaves them as they are.
    pub fn put_reviewed_note(
        &mut self,
        note: &NoteRecord,
        links: &[String],
        writes: Option<&[AgentWriteRow]>,
        scope: Option<&super::AiWriteScope>,
        review: Option<&super::LinkReview>,
    ) -> Result<()> {
        let tx = self.conn.transaction()?;
        if let Some(scope) = scope {
            scope.check(
                &tx,
                &note.id,
                note.book_id.as_deref(),
                note.body_version == 0,
            )?;
        }
        if let Some(target) = review {
            // A reviewed link depends on two live notes. The normal version
            // check below still guards the source body and all index writes.
            let valid: bool = tx.query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM notes s, notes t
                    WHERE s.id=?1 AND s.deleted_at IS NULL AND s.purged_at IS NULL
                      AND s.book_id IS ?2 AND t.id=?3 AND t.deleted_at IS NULL
                      AND t.purged_at IS NULL AND t.body_version=?4
                      AND t.book_id IS ?5 AND t.title=?6
                      AND NOT EXISTS(SELECT 1 FROM notes old WHERE old.id=?7
                                     AND old.deleted_at IS NULL AND old.purged_at IS NULL)
                )",
                params![
                    note.id,
                    note.book_id,
                    target.target_id,
                    target.target_version,
                    target.target_book_id,
                    target.target_title,
                    target.missing_id,
                ],
                |row| row.get(0),
            )?;
            if !valid {
                return Err(StorageError::BodyStale);
            }
        }
        let written = tx.execute(
            "INSERT INTO notes (id, title, title_hlc, body_md, ydoc, book_id, book_hlc,
                                status, status_hlc, pinned, pinned_hlc,
                                created_at, updated_at, deleted_at, deleted_hlc, body_version,
                                dates_hlc)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16 + 1, ?17)
             ON CONFLICT (id) DO UPDATE SET
               title = CASE WHEN excluded.title_hlc > title_hlc THEN excluded.title ELSE title END,
               title_hlc = MAX(excluded.title_hlc, title_hlc),
               book_id = CASE WHEN excluded.book_hlc > book_hlc THEN excluded.book_id ELSE book_id END,
               book_hlc = MAX(excluded.book_hlc, book_hlc),
               status = CASE WHEN excluded.status_hlc > status_hlc THEN excluded.status ELSE status END,
               status_hlc = MAX(excluded.status_hlc, status_hlc),
               pinned = CASE WHEN excluded.pinned_hlc > pinned_hlc THEN excluded.pinned ELSE pinned END,
               pinned_hlc = MAX(excluded.pinned_hlc, pinned_hlc),
               deleted_at = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                                 THEN excluded.deleted_at ELSE deleted_at END,
               deleted_hlc = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                                  THEN excluded.deleted_hlc ELSE deleted_hlc END,
               body_md = excluded.body_md, ydoc = excluded.ydoc,
               body_version = excluded.body_version,
               created_at = CASE WHEN excluded.dates_hlc > dates_hlc
                                 THEN excluded.created_at ELSE created_at END,
               updated_at = CASE WHEN excluded.dates_hlc > dates_hlc
                                 THEN excluded.updated_at ELSE MAX(excluded.updated_at, updated_at) END,
               dates_hlc = MAX(excluded.dates_hlc, dates_hlc)
             WHERE purged_at IS NULL AND body_version = ?16",
            params![
                note.id,
                note.title,
                note.title_hlc,
                note.body_md,
                note.ydoc,
                note.book_id,
                note.book_hlc,
                note.status,
                note.status_hlc,
                note.pinned,
                note.pinned_hlc,
                note.created_at,
                note.updated_at,
                note.deleted_at,
                note.deleted_hlc,
                note.body_version,
                note.dates_hlc
            ],
        )?;
        if written == 0 {
            return Err(refusal(&tx, &note.id)?);
        }
        tx.execute("DELETE FROM links WHERE source_id = ?1", [&note.id])?;
        let mut insert =
            tx.prepare("INSERT OR IGNORE INTO links (source_id, target_id) VALUES (?1, ?2)")?;
        for target in links {
            insert.execute(params![note.id, target])?;
        }
        drop(insert);
        if let Some(rows) = writes {
            put_agent_writes(&tx, &note.id, rows)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// `put_note_with_writes` for a write whose body is the one stored at `note.body_version`: the
    /// same merge of each metadata field and the same compare-and-set, which moves the version on
    /// as any write does (another process reads a moved version as a write to take in), while the
    /// body, its Yjs state and the link index stay as stored. A note with no row is refused with
    /// `E_NOTE_NOT_FOUND`, so its writer writes it whole.
    pub fn put_scoped_meta(
        &mut self,
        note: &NoteMeta,
        writes: Option<&[AgentWriteRow]>,
        scope: Option<&super::AiWriteScope>,
    ) -> Result<()> {
        let tx = self.conn.transaction()?;
        if let Some(scope) = scope {
            scope.check(&tx, &note.id, note.book_id.as_deref(), false)?;
        }
        let written = tx.execute(
            "UPDATE notes SET
               title = CASE WHEN ?3 > title_hlc THEN ?2 ELSE title END,
               title_hlc = MAX(?3, title_hlc),
               book_id = CASE WHEN ?5 > book_hlc THEN ?4 ELSE book_id END,
               book_hlc = MAX(?5, book_hlc),
               status = CASE WHEN ?7 > status_hlc THEN ?6 ELSE status END,
               status_hlc = MAX(?7, status_hlc),
               pinned = CASE WHEN ?9 > pinned_hlc THEN ?8 ELSE pinned END,
               pinned_hlc = MAX(?9, pinned_hlc),
               deleted_at = CASE WHEN COALESCE(?13, '') > COALESCE(deleted_hlc, '')
                                 THEN ?12 ELSE deleted_at END,
               deleted_hlc = CASE WHEN COALESCE(?13, '') > COALESCE(deleted_hlc, '')
                                  THEN ?13 ELSE deleted_hlc END,
               body_version = ?15 + 1,
               created_at = CASE WHEN ?14 > dates_hlc THEN ?10 ELSE created_at END,
               updated_at = CASE WHEN ?14 > dates_hlc
                                 THEN ?11 ELSE MAX(?11, updated_at) END,
               dates_hlc = MAX(?14, dates_hlc)
             WHERE id = ?1 AND purged_at IS NULL AND body_version = ?15",
            params![
                note.id,
                note.title,
                note.title_hlc,
                note.book_id,
                note.book_hlc,
                note.status,
                note.status_hlc,
                note.pinned,
                note.pinned_hlc,
                note.created_at,
                note.updated_at,
                note.deleted_at,
                note.deleted_hlc,
                note.dates_hlc,
                note.body_version
            ],
        )?;
        if written == 0 {
            return Err(refusal(&tx, &note.id)?);
        }
        if let Some(rows) = writes {
            put_agent_writes(&tx, &note.id, rows)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_trash(&self) -> Result<Vec<TrashedNote>> {
        let mut statement = self.conn.prepare_cached(TRASH_LIST_SQL)?;
        let rows = statement.query_map([], |row| {
            Ok(TrashedNote {
                id: row.get(0)?,
                title: row.get(1)?,
                deleted_at: row.get(2)?,
                book_id: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    #[cfg(test)]
    pub fn put_note_with_writes(
        &mut self,
        note: &NoteRecord,
        links: &[String],
        writes: Option<&[AgentWriteRow]>,
    ) -> Result<()> {
        self.put_scoped_note(note, links, writes, None)
    }

    #[cfg(test)]
    pub fn put_note_meta(
        &mut self,
        note: &NoteMeta,
        writes: Option<&[AgentWriteRow]>,
    ) -> Result<()> {
        self.put_scoped_meta(note, writes, None)
    }

    /// `put_note_with_writes` leaving the agent_writes rows alone.
    #[cfg(test)]
    pub fn put_note(&mut self, note: &NoteRecord, links: &[String]) -> Result<()> {
        self.put_note_with_writes(note, links, None)
    }

    /// Live notes outside `exclude_book` that link to `id` (the link index), the note itself left
    /// out, most recently updated first, then by ID; at most `limit`, without excerpts.
    pub fn list_backlinks(
        &self,
        id: &str,
        exclude_book: &str,
        limit: u32,
    ) -> Result<Vec<NoteSummary>> {
        let mut statement = self.conn.prepare_cached(BACKLINKS_SQL)?;
        let rows = statement.query_map(
            rusqlite::named_params! { "@id": id, "@excludeBook": exclude_book, "@limit": limit },
            summary,
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Track local writes, other connections' commits, and database restores (SQLite's
    /// backup API increments the schema version on the destination connection).
    pub(crate) fn graph_storage_version(&self) -> Result<(u64, u32, i64)> {
        Ok((
            self.conn.total_changes(),
            self.data_version()?,
            self.schema_cookie()?,
        ))
    }

    pub(crate) fn schema_cookie(&self) -> Result<i64> {
        Ok(self
            .conn
            .pragma_query_value(None, "schema_version", |row| row.get(0))?)
    }

    pub(crate) fn graph_eligibility(
        &self,
        exclude_book: &str,
        book_ids: Option<&[String]>,
    ) -> Result<GraphEligibility> {
        // Deferred: one read snapshot for both queries, never taking (or waiting on) the write lock
        // the connection's default Immediate behavior would.
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Deferred)?;
        let encode = |ids: &[String]| {
            serde_json::to_string(ids)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
        };
        let books = book_ids.map(encode).transpose()?;
        let eligible_notes: Vec<String> = tx
            .prepare_cached(
                "SELECT id FROM notes INDEXED BY notes_list
             WHERE deleted_at IS NULL AND purged_at IS NULL AND (book_id IS NULL OR book_id <> ?1)
               AND (?2 IS NULL OR book_id IN (SELECT value FROM json_each(?2)))",
            )?
            .query_map(params![exclude_book, books], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        // Every excluded link has a live source in this scope. Drive a
        // workspace read from those IDs so unrelated edges need no scan.
        let has_pairs = eligible_notes.len() > 1;
        let selected = book_ids.map(|_| encode(&eligible_notes)).transpose()?;
        GraphEligibility::from_links(eligible_notes, |add| {
            if has_pairs {
                let sql = if selected.is_some() {
                    "SELECT l.source_id, l.target_id FROM json_each(?1) s
                     CROSS JOIN links l ON l.source_id = s.value"
                } else {
                    "SELECT source_id, target_id FROM links"
                };
                let mut stmt = tx.prepare_cached(sql)?;
                let mut rows = stmt.query(rusqlite::params_from_iter(selected.iter()))?;
                while let Some(row) = rows.next()? {
                    let a = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
                    let b = row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?;
                    add(a, b);
                }
            }
            tx.commit()?;
            Ok(())
        })
    }

    /// Recent or explicitly selected live notes, plus both endpoints of each displayed live link.
    pub fn link_graph(
        &self,
        exclude_book: &str,
        limit: u32,
        selection: Option<&GraphWindow>,
    ) -> Result<LinkGraph> {
        // Deferred: a read-only snapshot that neither takes nor waits on the write lock.
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Deferred)?;
        let mut links = Vec::new();
        let mut unresolved = Vec::new();
        // Route rows directly into the two response lists. The extra probe
        // tells us the window is capped without decoding its strings.
        let mut read_links = |mut rows: rusqlite::Rows<'_>| -> rusqlite::Result<bool> {
            while let Some(row) = rows.next()? {
                if links.len() + unresolved.len() == limit as usize {
                    return Ok(true);
                }
                let pair = (row.get(0)?, row.get(1)?);
                if row.get::<_, bool>(2)? {
                    links.push(pair);
                } else {
                    unresolved.push(pair);
                }
            }
            Ok(false)
        };
        let probe = i64::from(limit) + 1;
        let links_capped = if let Some(window) = selection {
            use GraphDirection::*;
            let ids = serde_json::to_string(&window.ids).unwrap_or_else(|_| "[]".into());
            let mut statement = tx.prepare_cached(GRAPH_WINDOW_SQL)?;
            read_links(statement.query(rusqlite::named_params! {
                "@excludeBook": exclude_book, "@limit": probe, "@ids": ids,
                "@incoming": matches!(window.direction, Incoming | Both),
                "@outgoing": window.direction != Incoming,
                "@inside": window.direction == Inside,
            })?)?
        } else {
            let mut statement = tx.prepare_cached(LINK_GRAPH_SQL)?;
            read_links(statement.query(rusqlite::named_params! {
                "@excludeBook": exclude_book, "@limit": probe
            })?)?
        };
        let mut notes = if selection.is_some() {
            Vec::new()
        } else {
            tx.prepare_cached(GRAPH_NOTES_SQL)?
                .query_map(
                    rusqlite::named_params! { "@excludeBook": exclude_book, "@noteLimit": MAX_GRAPH_NOTES_RAW + 1 },
                    graph_note,
                )?
                .collect::<rusqlite::Result<Vec<_>>>()?
        };
        let notes_capped = notes.len() > MAX_GRAPH_NOTES_RAW as usize;
        if notes_capped {
            notes.pop();
        }
        if notes_capped || selection.is_some() {
            let known: HashSet<&str> = notes.iter().map(|note| note.id.as_str()).collect();
            // Both endpoints of live links, and the live source of each unresolved link (its
            // target is missing or trashed, so it has no summary to hydrate).
            let missing: HashSet<&String> = links
                .iter()
                .flat_map(|(a, b)| [a, b])
                .chain(unresolved.iter().map(|(source, _)| source))
                .chain(selection.into_iter().flat_map(|window| window.ids.iter()))
                .filter(|id| !known.contains(id.as_str()))
                .collect();
            if !missing.is_empty() {
                // Serialize borrowed IDs once, without cloning the endpoints
                // or retaining a second collection of full summary records.
                let ids = serde_json::to_string(&missing).unwrap_or_else(|_| "[]".into());
                notes.reserve_exact(missing.len());
                let mut statement = tx.prepare_cached(GRAPH_ENDPOINTS_SQL)?;
                for row in statement.query_map(
                    rusqlite::named_params! { "@ids": ids, "@excludeBook": exclude_book },
                    graph_note,
                )? {
                    notes.push(row?);
                }
            }
        }
        tx.commit()?;
        notes.sort_unstable_by(|a, b| a.id.cmp(&b.id));
        Ok(LinkGraph {
            notes_capped,
            links_capped,
            notes,
            links,
            unresolved,
        })
    }

    pub fn note_bodies(&self, ids: &[String]) -> Result<Vec<(String, String)>> {
        let mut statement = self.conn.prepare_cached(
            "SELECT id, body_md FROM notes
             WHERE id IN (SELECT value FROM json_each(?1))
               AND deleted_at IS NULL AND purged_at IS NULL",
        )?;
        let ids = serde_json::to_string(ids).unwrap_or_else(|_| "[]".into());
        let rows = statement.query_map([ids], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}

/// Why a note write changed no row: the note was purged (left alone), its body moved on from the
/// version the write is based on, or it has no row at all.
fn refusal(tx: &rusqlite::Transaction<'_>, id: &str) -> Result<StorageError> {
    let purged: Option<bool> = tx
        .query_row(
            "SELECT purged_at IS NOT NULL FROM notes WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(match purged {
        Some(true) => StorageError::Purged,
        Some(false) => StorageError::BodyStale,
        None => StorageError::Refused("E_NOTE_NOT_FOUND"),
    })
}

/// Replaces the note's agent_writes rows, each keeping whether it was seen.
fn put_agent_writes(
    tx: &rusqlite::Transaction<'_>,
    note_id: &str,
    rows: &[AgentWriteRow],
) -> Result<()> {
    let ids = serde_json::to_string(&rows.iter().map(|row| &row.write_id).collect::<Vec<_>>())
        .map_err(|_| StorageError::Refused("E_NOTE_WRITES_INVALID"))?;
    tx.execute(
        AGENT_WRITES_KEEP_SQL,
        rusqlite::named_params! { "@noteId": note_id, "@ids": ids },
    )?;
    let mut put = tx.prepare_cached(AGENT_WRITES_PUT_SQL)?;
    for row in rows {
        put.execute(rusqlite::named_params! {
            "@noteId": note_id,
            "@writeId": row.write_id,
            "@kind": row.kind,
            "@name": row.name,
            "@at": row.at,
            "@created": row.created,
        })?;
    }
    Ok(())
}
