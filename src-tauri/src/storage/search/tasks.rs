//! Derived task lines. Search can use live Markdown while this queue drains.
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
    let Some(state) = term.field.task_state() else {
        return Ok(None);
    };
    conn.prepare_cached(
        "SELECT t.at,t.checked,t.line FROM note_tasks t JOIN notes n ON n.id=t.note_id
         WHERE t.note_id=?1 AND n.body_version=?2 AND n.deleted_at IS NULL
           AND (?3=-1 OR t.checked=?3) AND instr(devot_fold(t.line),devot_fold(?4))>0
         ORDER BY t.at LIMIT 1",
    )?
    .query_row(
        params![note.id, note.body_version, state, term.value],
        |row| {
            Ok((
                super::TaskPosition {
                    at: row.get(0)?,
                    checked: row.get(1)?,
                },
                row.get(2)?,
            ))
        },
    )
    .optional()
}
