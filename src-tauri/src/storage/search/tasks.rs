//! Derived task lines. Search can use live Markdown while this queue drains.
use super::super::{Store, TaskRow, TaskState};
use rusqlite::{Connection, OptionalExtension, Result, params};
use std::time::{Duration, Instant};

const MAX_TASKS: usize = 2048;
const MAX_BYTES: i64 = 2 * 1024 * 1024;
const NEXT: &str = "SELECT note_id FROM task_pending WHERE overflow = 0 ORDER BY seq LIMIT 1";

pub(super) fn pending(conn: &Connection) -> Result<bool> {
    conn.prepare_cached(NEXT)?.exists([])
}

pub(super) fn rebuild(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "DELETE FROM note_tasks;
         DELETE FROM task_pending;
         INSERT INTO task_pending(note_id)
           SELECT id FROM notes WHERE deleted_at IS NULL AND purged_at IS NULL AND instr(body_md, '[') > 0;"
    )?;
    catch_up(conn, None)?;
    Ok(())
}

pub(super) fn catch_up(conn: &Connection, budget: Option<Duration>) -> Result<bool> {
    let start = Instant::now();
    let mut next = conn.prepare_cached(NEXT)?;
    let mut get = conn.prepare_cached(
        "SELECT CASE WHEN length(CAST(body_md AS BLOB)) <= ?2 THEN body_md END
           FROM notes WHERE id=?1",
    )?;
    let mut insert = conn.prepare_cached(
        "INSERT INTO note_tasks(note_id, at, checked, line) VALUES (?1,?2,?3,?4)",
    )?;
    let mut done = conn.prepare_cached("DELETE FROM task_pending WHERE note_id=?1")?;
    let mut skip = conn.prepare_cached("UPDATE task_pending SET overflow=1 WHERE note_id=?1")?;
    while let Some(id) = next
        .query_row([], |row| row.get::<_, String>(0))
        .optional()?
    {
        let body: Option<String> = get.query_row(params![id, MAX_BYTES], |row| row.get(0))?;
        if let Some(body) = body
            && let Some(lines) = lines(&body)
        {
            // Convert each prefix only once, even on a note with many tasks.
            let (mut byte, mut at) = (0, 0);
            for task in lines {
                at += body[byte..task.at].encode_utf16().count();
                byte = task.at;
                insert.execute(params![id, at as i64, task.checked, task.text()])?;
            }
            done.execute([id])?;
        } else {
            skip.execute([id])?;
        }
        if budget.is_some_and(|limit| start.elapsed() >= limit) {
            return next.exists([]);
        }
    }
    Ok(false)
}

fn lines(body: &str) -> Option<Vec<super::TaskLine<'_>>> {
    let rows: Vec<_> = super::task_lines(body).take(MAX_TASKS + 1).collect();
    (rows.len() <= MAX_TASKS).then_some(rows)
}

pub(super) fn indexed(
    conn: &Connection,
    note: &super::NoteSummary,
    term: &super::TextCondition,
) -> Result<Option<(super::TaskPosition, String)>> {
    let Some((state, needle)) = term.task_filter() else {
        return Ok(None);
    };
    conn.prepare_cached(
        "SELECT t.at,t.checked,t.line FROM note_tasks t JOIN notes n ON n.id=t.note_id
         WHERE t.note_id=?1 AND n.body_version=?2 AND n.deleted_at IS NULL
           AND (?3=-1 OR t.checked=?3) AND (?4='' OR instr(devot_fold(t.line),devot_fold(?4))>0)
         ORDER BY t.at LIMIT 1",
    )?
    .query_row(params![note.id, note.body_version, state, needle], |row| {
        Ok((
            super::TaskPosition {
                at: row.get(0)?,
                checked: row.get(1)?,
            },
            row.get(2)?,
        ))
    })
    .optional()
}

impl Store {
    pub fn task_rows(
        &self,
        ids: &[String],
        filter: TaskState,
        limit: u32,
        term: &str,
    ) -> super::Result<Vec<TaskRow>> {
        let needle = super::fold_text(term);
        let state = match filter {
            TaskState::Task => -1,
            TaskState::Todo => 0,
            TaskState::Done => 1,
        };
        let mut result = Vec::new();
        // Keep the source cursor open so both reads see the same revision.
        let mut notes = self.conn.prepare_cached(
            "SELECT n.id,n.body_version,p.note_id IS NOT NULL
             FROM json_each(?1) j JOIN notes n ON n.id=j.value
             LEFT JOIN task_pending p ON p.note_id=n.id
             WHERE n.deleted_at IS NULL AND n.purged_at IS NULL ORDER BY j.key",
        )?;
        let mut fallback = self
            .conn
            .prepare_cached("SELECT body_md FROM notes WHERE id=?1")?;
        let mut indexed = self.conn.prepare_cached(
            "SELECT at,checked,substr(line,1,?3),
                    CASE WHEN pos>11 THEN '…' || substr(line,pos-10,?3-1) END
             FROM (SELECT at,checked,line,CASE WHEN ?5='' THEN 1 ELSE instr(devot_fold(line),?5) END pos
                   FROM note_tasks WHERE note_id=?1 AND (?2=-1 OR checked=?2))
             WHERE pos>0 ORDER BY at LIMIT ?4",
        )?;
        let mut rows = notes.query([serde_json::to_string(ids).expect("string IDs")])?;
        while let Some(row) = rows.next()? {
            let remaining = limit as usize - result.len();
            if remaining == 0 {
                break;
            }
            let note_id: String = row.get(0)?;
            let body_version = row.get(1)?;
            let make = |at, checked, text, excerpt| TaskRow {
                excerpt,
                note_id: note_id.clone(),
                body_version,
                at,
                checked,
                text,
            };
            if row.get::<_, bool>(2)? {
                let body = fallback.query_row([&note_id], |r| r.get::<_, String>(0))?;
                let (mut byte, mut at) = (0, 0);
                for (task, excerpt) in super::task_lines(&body)
                    .filter(|t| state == -1 || i32::from(t.checked) == state)
                    .filter_map(|task| {
                        let text = task.text();
                        let pos = if needle.is_empty() {
                            0
                        } else {
                            let folded = super::fold_text(text);
                            folded[..folded.find(&needle)?].chars().count()
                        };
                        let excerpt = (pos > 10).then(|| {
                            std::iter::once('…')
                                .chain(text.chars().skip(pos - 10))
                                .take(super::EXCERPT_CHARS)
                                .collect()
                        });
                        Some((task, excerpt))
                    })
                    .take(remaining)
                {
                    at += body[byte..task.at].encode_utf16().count();
                    byte = task.at;
                    result.push(make(
                        at as i64,
                        task.checked,
                        task.text().chars().take(super::EXCERPT_CHARS).collect(),
                        excerpt,
                    ));
                }
            } else {
                let mut tasks = indexed.query(params![
                    note_id,
                    state,
                    super::EXCERPT_CHARS as i64,
                    remaining as i64,
                    needle
                ])?;
                while let Some(t) = tasks.next()? {
                    result.push(make(t.get(0)?, t.get(1)?, t.get(2)?, t.get(3)?));
                }
            }
        }
        Ok(result)
    }
}
